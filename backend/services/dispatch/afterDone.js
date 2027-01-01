'use strict';

/**
 * Finished work that is paid from a card hold (paid help, a Crew Day) and that its requester hasn't answered: silence
 * counts, as it does for Tasks (services/gigConfirm.js), and never without a word before.
 *
 *   The day and time it counts from is written on the proof when the work is reported done (`confirm_at`): three days for
 *   paid help, one for a Crew Day. Everybody reads it from the first notice on.
 *   A reminder after a day (paid help). A last one before the time, by notice and by email. It is written down
 *   (`last_told_at`) only once it is stored and on its way, nothing is charged without it, and never less than half a day
 *   after it: a last reminder that went out late moves the time.
 *   A problem reported by then stops it (lifecycle.attention); a person's own confirm ends it.
 *   When the hold is gone meanwhile, nothing counts: its requester is asked to hold the amount again, whoever did the work
 *   hears that, and the days begin anew once it is held (`hold_gone`, `held_again_at`).
 *   A last reminder that can't be sent for two days after the time gives the request to support (jobs/dispatchSweep.js).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { money } = require('../businessMoney/shared');
const { timeWords } = require('../gigConfirm');
const notices = require('./notices');

const HOUR = 60 * 60 * 1000;
const WAIT_MS = { crew_day: 24 * HOUR, individual_paid: 72 * HOUR };
const FIRST_MS = 24 * HOUR;
const LAST_CALL_MS = 36 * HOUR;
const JUST_DONE_MS = 2 * HOUR;
const AFTER_TOLD_MS = 12 * HOUR;
const UNTOLD_MS = 48 * HOUR;

/** Whether silence counts for this dispatch: its money is a card hold of its own. */
const counts = (dispatch) => Boolean(WAIT_MS[dispatch.route_mode]) && Boolean(dispatch.payment_id) && !dispatch.linked_quote_id;
const confirmAt = (dispatch) => {
  const proof = dispatch.completion_proof || {};
  return Date.parse(proof.confirm_at) || Date.parse(proof.reported_at || dispatch.updated_at) + WAIT_MS[dispatch.route_mode];
};

/** "If you don’t answer or report a problem by …", for the requester; null when nothing happens by itself. */
function silenceWords(dispatch, at = confirmAt(dispatch)) {
  if (dispatch.status !== 'reported_done' || !counts(dispatch) || dispatch.completion_proof?.hold_gone) return null;
  return `If you don’t answer or report a problem by ${timeWords(at)}, it counts as confirmed and you pay the ${money(dispatch.price_cents)}.`;
}

/** The same for whoever did the work. */
const waitWords = (dispatch) => (dispatch.status !== 'reported_done' || !counts(dispatch) || dispatch.completion_proof?.hold_gone ? null
  : `If no answer comes by ${timeWords(confirmAt(dispatch))}, your work counts as confirmed and your payment starts.`);

const PACIFIC_HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' });
/** Between 9 AM and 8 PM Pacific: no reminder rings at night anywhere in the country. */
const isDay = (now) => { const hour = Number(PACIFIC_HOUR.format(new Date(now))); return hour >= 9 && hour < 20; };

/** Which reminder is due now, or null. */
function stageOf(dispatch, now) {
  const proof = dispatch.completion_proof || {};
  if (dispatch.status !== 'reported_done' || !counts(dispatch) || proof.last_told_at || proof.hold_gone || !isDay(now)) return null;
  const since = now - Date.parse(proof.held_again_at || proof.reported_at || dispatch.updated_at);
  if (since < JUST_DONE_MS) return null;
  if (confirmAt(dispatch) - now <= LAST_CALL_MS) return 'last';
  return since >= FIRST_MS && !proof.reminded_at ? 'first' : null;
}

const doerOf = async (dispatch) => {
  const { data } = await supabaseAdmin.from('User').select('name, username').eq('id', dispatch.accepted_fulfiller_id).maybeSingle();
  if (!data) return 'They';
  return dispatch.accepted_fulfiller_type === 'person' ? require('./people').firstNameOf(data) : data.name || data.username || 'The business';
};

/** The reminder that is due, sent once. Answers true when one went out; throws when the last one couldn't, so the next run tries again. */
async function remind(dispatch, now = Date.now()) {
  const stage = stageOf(dispatch, now);
  if (!stage) return false;
  const last = stage === 'last';
  const at = last ? Math.max(confirmAt(dispatch), now + AFTER_TOLD_MS) : confirmAt(dispatch);
  const doer = await doerOf(dispatch);
  const what = notices.what(dispatch);
  const title = `${last ? 'Last reminder: did' : 'Did'} ${doer} finish it? ${what}`;
  const again = dispatch.completion_proof?.held_again_at;
  const key = `dispatch-remind:${dispatch.id}:${Date.parse(dispatch.completion_proof?.reported_at || dispatch.updated_at)}:${stage}${again ? `:${Date.parse(again)}` : ''}`;
  const words = silenceWords(dispatch, at);
  await notices.toRequester(dispatch, {
    // Money that is about to move reaches a person who turned the other notices off.
    type: last ? 'payment_auth_expiring' : 'dispatch_status', title, body: `${doer} marked it done. ${words}`,
    metadata: { dispatch_id: dispatch.id, status: 'reported_done' }, idempotencyKey: key,
  });
  const { data: stored, error: readError } = await supabaseAdmin.from('Notification').select('id').eq('idempotency_key', key).limit(1);
  if (readError) throw new Error(`The reminder could not be read back: ${readError.message}`);
  if (!stored?.length) throw new Error('The reminder wasn’t stored');
  if (last) {
    await emailRequester(dispatch, title, [`${doer} marked it done. ${words}`,
      'If all is well, confirm it on its page. If something is wrong, press “Something’s wrong” there: then nobody is paid until support has looked at it.']);
  }
  const told = new Date(now).toISOString();
  const { data: saved, error } = await supabaseAdmin.from('Dispatch')
    .update({ updated_at: told, completion_proof: { ...(dispatch.completion_proof || {}), confirm_at: new Date(at).toISOString(), ...(last ? { last_told_at: told } : { reminded_at: told }) } })
    .eq('id', dispatch.id).eq('status', 'reported_done').eq('updated_at', dispatch.updated_at).select('id');
  if (error) throw new Error(`The reminder could not be written down: ${error.message}`);
  return Boolean(saved?.length);
}

/** The requester's own email. Throws when they have an address and nothing could be sent to it. */
async function emailRequester(dispatch, heading, paragraphs) {
  const { data: user, error } = await supabaseAdmin.from('User').select('email').eq('id', dispatch.origin_user_id).maybeSingle();
  if (error) throw new Error(`The address could not be read: ${error.message}`);
  if (!user?.email) return;
  const sent = await require('../emailService').sendClaimNoticeEmail({ toEmail: user.email, heading, paragraphs, buttonLabel: 'Open the request', path: notices.requesterLink(dispatch.id) });
  if (!sent?.success) throw new Error('The email could not be sent');
}

/** What is written on the proof, only while nothing else has changed: each note moves `updated_at`, which the database does by itself only with the status. */
async function write(dispatch, proof) {
  const { data, error } = await supabaseAdmin.from('Dispatch').update({ completion_proof: proof, updated_at: new Date().toISOString() })
    .eq('id', dispatch.id).eq('status', 'reported_done').eq('updated_at', dispatch.updated_at).select('id');
  if (error) throw new Error(`The hold could not be written down: ${error.message}`);
  return Boolean(data?.length);
}

const toDoer = (dispatch, text, key) => (dispatch.accepted_fulfiller_type === 'person'
  ? notices.toPerson(dispatch.accepted_fulfiller_id, dispatch, { ...text, idempotencyKey: `${key}-helper` })
  : notices.toTeam(dispatch.accepted_fulfiller_id, { ...text, link: notices.businessLink(dispatch.accepted_fulfiller_id, dispatch.id),
    metadata: { dispatch_id: dispatch.id, business_id: dispatch.accepted_fulfiller_id }, idempotencyKeyPrefix: key }));

/** The hold of finished work is gone: from now on nothing counts by itself, and both hear what comes next (`quiet`: its requester is paying again already). */
async function holdGone(dispatch, payment, { quiet = false } = {}) {
  if (dispatch.status !== 'reported_done' || !counts(dispatch) || dispatch.completion_proof?.hold_gone === payment.id) return false;
  if (!(await write(dispatch, { ...(dispatch.completion_proof || {}), hold_gone: payment.id }))) return false;
  if (quiet) return true;
  const what = notices.what(dispatch);
  const key = `dispatch-hold-gone:${dispatch.id}:${payment.id}`;
  await notices.toRequester(dispatch, { type: 'payment_auth_expiring', title: `Hold the money for ${what} again`,
    body: `${await doerOf(dispatch)} marked it done and hasn’t been paid. The hold on your card has ended. Open the request to hold ${money(dispatch.price_cents)} again.`, idempotencyKey: key });
  await toDoer(dispatch, { type: 'dispatch_payment', title: `The money for ${what} isn’t held at the moment`,
    body: 'The hold on the card has ended. We’ve asked them to hold it again, and we tell you when it is.' }, key);
  return true;
}

/** The amount is held again for finished work: its days begin anew, with their own reminders. */
async function heldAgain(dispatch, payment) {
  const { hold_gone: gone, last_told_at: _told, reminded_at: _reminded, ...proof } = dispatch.completion_proof || {};
  if (!gone || gone === payment.id || !counts(dispatch)) return false;
  const now = Date.now();
  const anew = { ...proof, held_again_at: new Date(now).toISOString(), confirm_at: new Date(now + WAIT_MS[dispatch.route_mode]).toISOString() };
  if (!(await write(dispatch, anew))) return false;
  await toDoer(dispatch, { type: 'dispatch_payment', title: `The money for ${notices.what(dispatch)} is held again`, body: waitWords({ ...dispatch, completion_proof: anew }) },
    `dispatch-held-again:${dispatch.id}:${payment.id}`);
  return true;
}

/** Whether the last reminder couldn't be sent for so long that support has to look: never charged, and never forgotten. */
const isUntold = (dispatch, now = Date.now()) => stageOf(dispatch, now) === 'last' && now >= confirmAt(dispatch) + UNTOLD_MS;

/** Whether silence counts now: the last reminder went out, and its time has passed. */
const isDue = (dispatch, now = Date.now()) => dispatch.status === 'reported_done' && counts(dispatch) && !dispatch.completion_proof?.hold_gone
  && Boolean(dispatch.completion_proof?.last_told_at) && now >= confirmAt(dispatch);

module.exports = { WAIT_MS, counts, confirmAt, silenceWords, waitWords, stageOf, remind, holdGone, heldAgain, isUntold, isDue, emailRequester };
