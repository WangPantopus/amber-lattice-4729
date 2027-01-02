'use strict';

/**
 * Ending work that has started (the founder's rule of December 27, 2026): one side suggests it; when the other agrees, the
 * held money goes back, without a fee and without a mark against anybody. When they don't agree, or nobody answers within a
 * day, support decides on /app/admin/handovers, as it does when the poster reports a problem with finished work: the money
 * goes back, or the work counts as confirmed and is charged. Both sides read why. The suggestion stands on the task (`Gig.ending`); the end itself is a stop
 * request like every other (services/gigStopService.js), with its proof from Stripe. While a suggestion is open nothing is
 * confirmed by itself (services/gigConfirm.js).
 */

const { createHash } = require('node:crypto');
const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { holdEnds, dollars, DAY_MS, NOT_HELD } = require('./gigHold');
const { timeWords, isDaytime, priceOf, silenceWords, isWaiting, isOnItsLastDay, confirmNote } = require('./gigConfirm');

const ANSWER_MS = DAY_MS;
/** On the last day of a hold: how long its poster has for themself first, unless the hold ends sooner than that. */
const POSTER_FIRST_MS = 2 * 60 * 60 * 1000;
const TOO_SOON_MS = 6 * 60 * 60 * 1000;
const OPEN = ['asked', 'with_support', 'agreed'];
const REASONS = {
  owner: [['not_as_agreed', 'The work isn’t what we agreed'], ['stopped', 'My helper stopped or didn’t come back'], ['changed_plans', 'My plans changed'], ['other', 'Something else']],
  worker: [['cant_finish', 'I can’t finish it'], ['not_as_described', 'The job isn’t as described'], ['cant_reach', 'I can’t get in or reach them'], ['other', 'Something else']],
};
/** Why support looks at it. */
const WHY = { no_answer: 'Nobody answered within a day', declined: 'You don’t agree on ending this task', again: 'This was suggested before and taken back', last_day: 'The hold on the card ends within a day', not_opened: 'Nobody has opened this booking', no_time: 'Nobody has confirmed this work, and no time counts for it' };
// Work of a booking that Pantopus made by itself, which goes to support without anybody having suggested to end it (21-hiring-hold-contract.md, section 7.4): neither of the two ends it alone from there.
const NOBODY_ASKED = new Set(['not_opened', 'no_time']);
function bookingLine(gig, { side, other }) {
  const price = priceOf(gig);
  if (side === 'owner') return `${other} reported ${titleOf(gig)} done. Support looks at it and decides whether ${price || 'it'} ${price ? 'is charged' : 'counts'}. You can confirm it yourself, or report a problem.`;
  return `${other} ${gig.ending.why === 'not_opened' ? 'hasn’t opened this booking' : 'hasn’t confirmed your work'}, so support looks at your work and decides. Nothing is charged meanwhile.`;
}
const reasonWords = (side, key) => (key === 'other' ? null : REASONS[side]?.find(([k]) => k === key)?.[1] || null);
const isOpen = (gig) => OPEN.includes(gig?.ending?.state);
const hasStarted = (gig) => gig?.status === 'in_progress' || isWaiting(gig);
const fail = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const REFUSED = {
  NOT_FOUND: ['Gig not found', 404],
  FORBIDDEN: ['Only the poster and the helper of this task can do this.', 403],
  CONFIRMED: ['This work is confirmed already. A refund goes through support.'],
  NOT_STARTED: ['Work on this task hasn’t started. You can call it off instead.'],
  NOT_OPEN: ['This has changed. Look at the task again.'],
  OTHER_SIDE: ['The other side answers this one.'],
  DECIDED: ['Support has decided about this work already. Write to them if something is new.'],
  NOTE: ['Write a sentence that both will read.', 400],
  NOT_DONE: ['This work isn’t marked done yet.'],
  NOT_HELD: ['Nothing is held for this task any more. Let the work stand, and its poster is asked to hold the amount again.'],
};
async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error || !data) throw fail('ENDING_NOT_SAVED', 'This couldn’t be saved. Please try again.', 503);
  if (data.error) { const [message, status] = REFUSED[data.error] || REFUSED.NOT_OPEN; throw fail(data.error, message, status); }
  return data;
}
const nameOf = (id, fallback, reader) => require('../utils/listingCreatorIdentity').loadTaskPersonName(id, fallback, reader);
const said = (ending, quiet) => {
  const reason = reasonWords(ending.side, ending.reason);
  return [reason && `“${reason}.”`, !quiet && ending.note && `“${ending.note}”`].filter(Boolean).join(' ');
};
const supportSays = (ending) => (ending?.decision_note ? ` They say: “${ending.decision_note}”` : '');
const answerBy = (ending) => new Date(Date.parse(ending.asked_at) + ANSWER_MS).toISOString();
/** Money that is held for it. A hold can have ended meanwhile, and then nothing goes back. */
const isHeld = (gig) => Boolean(priceOf(gig)) && !NOT_HELD.includes(gig.payment_status);
const moneyIfAgreed = (gig, side, other) => (!priceOf(gig) ? 'If you agree, the task ends and nobody owes anything.'
  : !isHeld(gig) ? `If you agree, the task ends. Nothing is charged, ${side === 'owner' ? '' : 'you aren’t paid for it, '}and nobody pays a fee.`
  : side === 'owner' ? 'If you agree, the hold on your card is released and nobody pays a fee.'
    : `If you agree, the ${priceOf(gig)} held for it goes back to ${other}. You aren’t paid for this task, and nobody pays a fee.`);

/**
 * What one side of a started task reads about ending it, and what they can do; null when there is nothing.
 * @param {object} gig     the task's row
 * @param {object} reader  { side: 'owner' | 'worker', other: the other side's name as the reader may read it, quiet: a block
 *   stands between them, so the reader sees the reason but not the other's own words (services/blockedTasks.js, wordsPass) }
 */
function viewFor(gig, { side, other, quiet = false }) {
  if (!hasStarted(gig)) return null;
  const { ending } = gig;
  // Support decided that finished work stands: the line about the confirmation says the rest.
  if (ending?.state === 'goes_on' && ending.done) return null;
  if (!isOpen(gig)) {
    return { state: ending?.state === 'goes_on' ? 'goes_on' : 'none', can: ['ask'], reasons: REASONS[side].map(([key, label]) => ({ key, label })),
      line: ending?.state === 'goes_on' ? `Support looked at it: the task goes on.${supportSays(ending)}` : null,
      rule: `Suggest ending this task to ${other}. If ${other} agrees, ${isHeld(gig) ? 'the held money goes back and nobody pays a fee' : 'it’s over and nobody owes anything'}. If not, or without an answer within a day, support decides.` };
  }
  if (ending.state === 'with_support' && NOBODY_ASKED.has(ending.why)) return { state: ending.state, mine: false, line: bookingLine(gig, { side, other }), answer_by: null, can: [] };
  const mine = ending.side === side;
  const words = said(ending, quiet);
  const line = ending.state === 'agreed' ? `This task is being ended${isHeld(gig) ? ', and the held money goes back' : ''}.`
    : ending.state === 'with_support' ? `${WHY[ending.why] || WHY.declined}, so support looks at it and decides. Nothing is ${priceOf(gig) ? 'charged' : 'confirmed'} meanwhile.${mine || !words ? '' : ` ${other} said: ${words}`}`
      : mine ? `You suggested ending this task. ${other} has until ${timeWords(answerBy(ending))} to answer. Without an answer support decides.`
        : `${other} suggests ending this task.${words ? ` ${words}` : ''} ${moneyIfAgreed(gig, side, other)} Answer by ${timeWords(answerBy(ending))}; without an answer support decides.`;
  return { state: ending.state, mine, line, answer_by: ending.state === 'asked' ? answerBy(ending) : null,
    can: ending.state === 'agreed' ? [] : mine ? ['withdraw'] : ending.state === 'asked' ? ['agree', 'decline'] : ['agree'] };
}

/** Everybody on one side of a task: the helper, or the poster and for a business whoever manages its tasks. */
const people = (gig, side) => (side === 'worker' ? [gig.accepted_by] : require('../jobs/remindToConfirm').posters(gig.user_id, gig.accepted_by));
const otherSide = (side) => (side === 'owner' ? 'worker' : 'owner');
const namesFor = async (gig, side) => (side === 'worker' ? nameOf(gig.user_id, 'The poster', gig.accepted_by) : nameOf(gig.accepted_by, 'Your helper', gig.user_id));
/** Answers whether this was news to anybody. */
async function tell(gig, side, key, write) {
  const other = await namesFor(gig, side);
  const { title, body } = write(other);
  let news = false;
  for (const userId of await people(gig, side)) {
    const stored = await require('./notificationService').createNotification({ userId, type: 'gig_ending', icon: '⚠️', link: `/gigs/${gig.id}`, title, body,
      metadata: { gig_id: gig.id }, idempotencyKey: `gig-ending:${gig.id}:${gig.ending?.request_id || 'none'}:${key}:${userId}` });
    news = news || Boolean(stored);
  }
  return news;
}
const quietly = (gigId, work) => work.catch((err) => logger.warn('Somebody was not told about the end of a task', { gigId, error: err.message }));
const titleOf = (gig) => `“${gig.title || 'your task'}”`;

async function ask({ gigId, actor, reason, note }) {
  const known = [...REASONS.owner, ...REASONS.worker].some(([key]) => key === reason);
  const { gig, first } = await rpc('ask_gig_ending', { p_gig_id: gigId, p_actor_id: actor.id, p_reason: known ? reason : 'other', p_note: note || null });
  if (first) {
    const side = otherSide(gig.ending.side);
    const quiet = Boolean(gig.ending.note) && !(await require('./blockedTasks').wordsPass(gig));
    await quietly(gigId, tell(gig, side, 'asked', (other) => ({ title: `${other} suggests ending ${titleOf(gig)}`, body: viewFor(gig, { side, other, quiet }).line })));
    // On the last day of a hold the email about it goes out by itself (sweep).
    if (gig.ending.why === 'again') await quietly(gigId, tellSupport(gig, 'The same side suggested ending it before and took it back.'));
  }
  return gig;
}

/** @param {'agree'|'decline'|'withdraw'} answer */
async function answer({ gigId, actor, answer: what, sessionScope }) {
  const { gig: before } = await read(gigId);
  const { gig, first } = await rpc('answer_gig_ending', { p_gig_id: gigId, p_actor_id: actor.id, p_answer: what });
  if (what === 'agree') return finish(gig, sessionScope);
  if (first && what === 'withdraw') {
    const side = otherSide(before.ending.side);
    // Finished work waits for its poster again: both read until when, and never a time that has passed.
    await quietly(gigId, tell({ ...gig, ending: before.ending }, side, 'withdrawn', (other) => ({ title: `${titleOf(gig)} goes on`,
      body: [`${other} took back the suggestion to end it.`, confirmNote(gig, { worker: side === 'worker', other })].filter(Boolean).join(' ') })));
    // The new time has its own last reminder, at once by day and with the morning's run by night. Without it nothing is charged.
    const isNew = isWaiting(gig) && gig.confirm_by && !gig.confirm_told_at && Date.parse(gig.confirm_by) !== Date.parse(before.confirm_by);
    if (isNew && !gig.completion_problem_at && isDaytime(Date.now())) await quietly(gigId, require('../jobs/remindToConfirm').remindLast(gig));
  }
  if (first && what === 'decline') {
    await quietly(gigId, tell(gig, gig.ending.side, 'declined', (other) => ({ title: `${other} doesn’t agree to end ${titleOf(gig)}`, body: 'Support looks at it and decides. They write to you if they need to know more.' })));
    await quietly(gigId, tellSupport(gig, 'They don’t agree on ending it.'));
  }
  return gig;
}

async function read(gigId) {
  const { data: gig, error } = await db.from('Gig').select('*').eq('id', gigId).maybeSingle();
  if (error) throw fail('ENDING_NOT_READ', 'This task couldn’t be read. Please try again.', 503);
  if (!gig) throw fail('NOT_FOUND', 'Gig not found', 404);
  return { gig };
}

/** Both said yes, or support did: the hold is let go with Stripe's proof, and the task is over. Can be done again until it is. */
async function finish(gig, sessionScope) {
  if (gig.status === 'cancelled') return gig; // over already: the same yes again
  const stop = require('./gigStopService');
  const { ending } = gig;
  const actorId = ending.agreed_by;
  const seen = await stop.preview({ gigId: gig.id, actorId, action: 'agreed_end' });
  const done = await stop.execute({ gigId: gig.id, actorId, action: 'agreed_end', requestId: ending.request_id, expectedTerms: seen.terms,
    sessionScope: sessionScope || createHash('sha256').update(`gig-ending:${gig.id}`).digest('hex'), reason: ending.by_support ? 'ended_by_support' : 'ended_by_agreement' });
  const { gig: after } = await read(gig.id);
  if (after.status === 'cancelled') require('./liveCards').followTask(gig.id, 'status-change');
  else logger.warn('A task that both agreed to end is not over yet', { gigId: gig.id, status: done.status });
  return after;
}

/**
 * What support decided, with the sentence both sides read. `end`: the money goes back. `confirm`: finished work counts as
 * confirmed and is charged, once, like a press of its poster. `go_on`: work under way goes on; finished work whose hold has
 * ended stands, and its poster is asked to hold the amount again.
 */
async function decide({ gigId, adminId, what, note }) {
  const review = what === 'confirm' ? require('./gigPaymentAcceptance').completionReview((await read(gigId)).gig) : null;
  const { gig, first } = await rpc('decide_gig_ending', { p_gig_id: gigId, p_admin_id: adminId, p_what: what, p_note: note, p_review: review });
  if (what === 'end') return finish(gig);
  if (what === 'confirm') return confirmed(gig);
  if (first) {
    const stands = isWaiting(gig);
    const key = `goes_on:${Date.parse(gig.ending.decided_at)}`;
    const says = supportSays(gig.ending);
    await quietly(gigId, tell(gig, 'owner', key, () => ({ title: `Support decided: ${titleOf(gig)} goes on`,
      body: `${stands ? `The work stands as done. Open the task to hold ${priceOf(gig)} again, then confirm the work.` : 'The task goes on as before.'}${says}` })));
    await quietly(gigId, tell(gig, 'worker', key, (other) => ({ title: `Support decided: ${titleOf(gig)} goes on`,
      body: `${stands ? `Your work stands as done. ${other} is asked to hold the money again and to confirm it.` : 'The task goes on as before.'}${says}` })));
  }
  return gig;
}

/** Charges what was held. An answer that is lost, or a charge that fails, is tried again (retryCaptureFailures); the helper hears from the confirmation itself. */
async function confirmed(gig) {
  if (gig.payment_id && !gig.owner_confirmed_at) {
    const { terms } = require('./gigPaymentAcceptance');
    // The decision stands and the approval is prepared: a charge that doesn't get through now is made by the next run.
    const captured = await require('../stripe/stripeService').capturePayment(gig.payment_id, terms(gig, gig.accepted_by, Math.round(Number(gig.price) * 100)))
      .catch((err) => { logger.error('A decided charge is tried again', { gigId: gig.id, paymentId: gig.payment_id, error: err.message }); return {}; });
    if (captured.canceled) throw fail('NOT_HELD', 'The bank has ended the hold, so nothing was charged. Its poster is asked to hold the amount again; the work stands.');
  }
  const { gig: after } = await read(gig.id);
  if (!after.owner_confirmed_at) return after;
  require('./liveCards').followTask(gig.id, 'completion-update');
  await quietly(gig.id, tellConfirmed(after));
  return after;
}

/** The poster reads what was decided and charged, once, also when the charge went through later. */
async function tellConfirmed(gig) {
  const price = priceOf(gig);
  const title = `Support decided: ${titleOf(gig)} counts as confirmed`;
  const body = `${price ? `${price} was charged to your card.` : 'The task is closed.'}${supportSays(gig.ending)} If something is new, write to support on the task’s page.`;
  if (await tell(gig, 'owner', 'confirmed', () => ({ title, body })) && price) await emailOwner(gig, title, body);
}

/** A card that was charged without its owner's press: they read it by email too. */
async function emailOwner(gig, heading, body) {
  const { data: users, error } = await db.from('User').select('email').in('id', await people(gig, 'owner'));
  if (error) throw new Error(error.message);
  const { isInternalBusinessEmail } = require('./businessClaim/internalEmail');
  for (const { email } of users || []) {
    if (email && !isInternalBusinessEmail(email)) await require('./emailService').sendClaimNoticeEmail({ toEmail: email, heading, paragraphs: [body], buttonLabel: 'Open the task', path: `/app/gigs/${gig.id}` });
  }
}

const escapeHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Support hears which task waits for them, from whom and why, and by when the hold ends. Answers whether the email went out. */
async function tellSupport(gig, why, { founder = false } = {}) {
  const { data: payment } = gig.payment_id ? await db.from('Payment').select('id, payment_status, amount_total, authorization_expires_at').eq('id', gig.payment_id).maybeSingle() : { data: null };
  const { data: both } = await db.from('User').select('id, email').in('id', [gig.user_id, gig.accepted_by]);
  const mail = (id) => both?.find((person) => person.id === id)?.email || 'no email on file';
  const url = `${process.env.WEB_APP_URL || process.env.APP_URL || 'https://pantopus.com'}/app/admin/handovers?task=${gig.id}`;
  const details = [['Task', String(gig.title || '').replace(/\s+/g, ' ')], ['Decide here', url], ['Poster', mail(gig.user_id)], ['Helper', mail(gig.accepted_by)],
    ...(gig.ending?.side ? [['Suggested by', gig.ending.side === 'owner' ? 'the poster' : 'the helper'], ['They said', [reasonWords(gig.ending.side, gig.ending.reason), gig.ending.note].filter(Boolean).join('. ') || 'nothing more']] : []),
    ['Work', isWaiting(gig) ? `marked done ${timeWords(gig.worker_completed_at)}` : 'under way'],
    ['Money', payment ? `${dollars(payment.amount_total)}, ${payment.payment_status}${holdEnds(payment) ? `, held until ${timeWords(holdEnds(payment))}` : ''}` : 'none, a free task']];
  const support = process.env.SUPPORT_EMAIL || 'support@pantopus.com';
  const sent = await require('./emailService').sendEmail({ to: founder ? [...new Set([support, ...await require('./adminAlerts').recipients()])] : support,
    subject: `[Task to decide] ${String(gig.title || 'A task').replace(/\s+/g, ' ')}`.slice(0, 120),
    text: `${why} Nothing is charged by itself before you decide.\n\n${details.map(([k, v]) => `${k}: ${v}`).join('\n')}`,
    html: `<p>${escapeHtml(why)} Nothing is charged by itself before you decide.</p><p>${details.map(([k, v]) => `<strong>${escapeHtml(k)}:</strong> ${k === 'Decide here' ? `<a href="${escapeHtml(v)}">${escapeHtml(v)}</a>` : escapeHtml(v)}`).join('<br>')}</p>` });
  if (!sent?.success) logger.error('A task to decide did not reach support by email', { gigId: gig.id, error: sent?.error });
  return Boolean(sent?.success);
}

/**
 * Finished work that never counts as confirmed by itself, because its hold ends too soon after it was marked done: when
 * nobody has confirmed it on the last day of the hold, support gets it, once. Nothing is charged by itself; the poster can
 * still confirm it, report a problem, or suggest ending it, and both sides read that support looks at it. The email to
 * support is the one that goes out a day before any hold ends (sweep).
 */
async function passLastDays(now) {
  const { data: rows, error } = await db.from('Gig').select('*, hold:Payment!gig_payment_id_fkey!inner(payment_status, authorization_expires_at)')
    .eq('status', 'completed').is('owner_confirmed_at', null).is('confirm_by', null).is('completion_problem_at', null).is('ending->>last_day', null).not('accepted_by', 'is', null)
    .eq('hold.payment_status', 'authorized').gt('hold.authorization_expires_at', new Date(now).toISOString()).lte('hold.authorization_expires_at', new Date(now + DAY_MS).toISOString())
    .order('worker_completed_at', { ascending: true }).limit(100);
  if (error) throw new Error(`Holds on their last day could not be read: ${error.message}`);
  let passed = 0;
  for (const { hold, ...gig } of rows || []) {
    const ends = holdEnds(hold);
    if (isOpen(gig) || !isWaiting(gig) || (ends - now > TOO_SOON_MS && now - Date.parse(gig.worker_completed_at) < POSTER_FIRST_MS)) continue;
    // Only if nothing has changed since it was read: a confirmation in the same moment comes first.
    const { data: marked } = await db.from('Gig').update({ ending: { ...(gig.ending || {}), last_day: new Date(ends).toISOString() } })
      .eq('id', gig.id).eq('updated_at', gig.updated_at).is('owner_confirmed_at', null).select('*').maybeSingle();
    if (!marked) continue;
    for (const side of ['owner', 'worker']) {
      await quietly(gig.id, tell(marked, side, `last_day:${ends}`, (other) => ({ title: `Support looks at ${titleOf(marked)}`, body: confirmNote(marked, { worker: side === 'worker', other }, now) })));
    }
    passed += 1;
  }
  return passed;
}

/** Whether `decide` has something to decide about this task right now. */
const waitsForSupport = (gig) => ['in_progress', 'completed'].includes(gig.status) && !gig.owner_confirmed_at && gig.ending?.state !== 'agreed'
  && Boolean(gig.completion_problem_at || gig.ending?.state === 'with_support' || isOnItsLastDay(gig));

/** The tasks that wait for support: a suggestion the two don't agree on, a problem with finished work, or finished work on the last day of its hold. For admins alone. */
async function list({ id = null } = {}) {
  let query = db.from('Gig').select('*').in('status', ['in_progress', 'completed']).is('owner_confirmed_at', null)
    .or('completion_problem_at.not.is.null,ending->>state.eq.with_support,and(ending->>last_day.not.is.null,confirm_by.is.null)').order('updated_at', { ascending: true }).limit(100);
  if (id) query = query.eq('id', id);
  const { data: gigs, error } = await query;
  if (error) throw new Error(`The tasks could not be read: ${error.message}`);
  const waiting = gigs.filter(waitsForSupport);
  const ids = waiting.map((gig) => gig.payment_id).filter(Boolean);
  const { data: payments, error: paymentError } = ids.length ? await db.from('Payment').select('id, payment_status, authorization_expires_at').in('id', ids) : { data: [] };
  if (paymentError) throw new Error(`The payments could not be read: ${paymentError.message}`);
  const rows = await Promise.all(waiting.map(async (gig) => {
    const payment = payments.find((one) => one.id === gig.payment_id);
    const ends = holdEnds(payment);
    return { id: gig.id, title: gig.title || 'A task', price_text: priceOf(gig), hold_ends_at: ends ? new Date(ends).toISOString() : null, held: Boolean(ends && ends > Date.now()),
      done_at: isWaiting(gig) ? gig.worker_completed_at : null, helper_note: gig.completion_note || null, problem_at: gig.completion_problem_at || null, last_day: !gig.completion_problem_at && isOnItsLastDay(gig),
      suggested_by: gig.ending?.state === 'with_support' ? gig.ending.side : null, why: gig.ending?.state === 'with_support' ? gig.ending.why : null,
      said: gig.ending?.state === 'with_support' ? [reasonWords(gig.ending.side, gig.ending.reason), gig.ending.note].filter(Boolean).join('. ') || null : null,
      poster: { id: gig.user_id, name: await nameOf(gig.user_id, 'The poster', gig.accepted_by) }, helper: { id: gig.accepted_by, name: await nameOf(gig.accepted_by, 'The helper', gig.user_id) } };
  }));
  // The hold that ends first comes first, then what isn't held any more, then free tasks.
  const order = (row) => (row.held ? Date.parse(row.hold_ends_at) : row.price_text ? Number.MAX_VALUE : Infinity);
  return rows.sort((x, y) => (order(x) === order(y) ? 0 : order(x) < order(y) ? -1 : 1));
}

/**
 * What the clock does: no answer within a day goes to support, and so does finished work on the last day of its hold; an end that stopped halfway is
 * finished, and a day before a hold ends support and the founder hear once more.
 */
async function sweep(now = Date.now()) {
  const { data: passed, error } = await db.rpc('pass_gig_endings_to_support', { p_limit: 100 });
  if (error) throw new Error(`Suggestions could not be passed on: ${error.message}`);
  for (const gig of passed || []) {
    const lastDay = gig.ending.why === 'last_day';
    for (const side of ['owner', 'worker']) {
      await quietly(gig.id, tell(gig, side, gig.ending.why, () => ({ title: `Support looks at ${titleOf(gig)}`, body: `${lastDay ? 'The hold on the card ends within a day' : 'Nobody answered the suggestion to end it within a day'}, so support decides. You can still agree yourselves on the task’s page.` })));
    }
    // The email about a hold on its last day goes out below.
    if (!lastDay) await quietly(gig.id, tellSupport(gig, 'Nobody answered the suggestion to end it within a day.'));
  }
  // Finished work of a booking that Pantopus made by itself, which no time counts for.
  const { data: unopened, error: unopenedError } = await db.rpc('pass_bookings_to_support', { p_limit: 100 });
  if (unopenedError) throw new Error(`Bookings could not be passed on: ${unopenedError.message}`);
  for (const gig of unopened || []) {
    for (const side of ['owner', 'worker']) await quietly(gig.id, tell(gig, side, gig.ending.why, (other) => ({ title: `Support looks at ${titleOf(gig)}`, body: bookingLine(gig, { side, other }) })));
    await quietly(gig.id, tellSupport(gig, `${WHY[gig.ending.why]}.`));
  }
  const { data: agreed, error: agreedError } = await db.from('Gig').select('*').eq('ending->>state', 'agreed').in('status', ['in_progress', 'completed'])
    .lte('ending->>agreed_at', new Date(now - 60 * 1000).toISOString()).limit(50);
  if (agreedError) throw new Error(`Ends could not be read: ${agreedError.message}`);
  for (const gig of agreed || []) await finish(gig).then((after) => (after.status === 'cancelled' ? require('./gigStopService').tellAgreed(gig.id, gig.ending.agreed_by, gig.ending.request_id) : null)).catch((err) => logger.error('A task could not be ended', { gigId: gig.id, code: err.code, error: err.message }));
  // Decided as confirmed, and the charge went through after the answer: the poster hears then.
  const { data: confirmedLately, error: confirmedError } = await db.from('Gig').select('*').eq('ending->>decision', 'confirm').gte('owner_confirmed_at', new Date(now - 2 * DAY_MS).toISOString()).limit(200);
  if (confirmedError) throw new Error(`Decisions could not be read: ${confirmedError.message}`);
  for (const gig of confirmedLately || []) await quietly(gig.id, tellConfirmed(gig));
  const lastDays = await passLastDays(now);
  let reminded = 0;
  for (const row of await list()) {
    if (!row.held || Date.parse(row.hold_ends_at) - now > DAY_MS) continue;
    const { gig } = await read(row.id);
    // Once for each hold: money that is held again has a last day of its own.
    if (gig.ending?.support_reminded === row.hold_ends_at) continue;
    const { data: marked } = await db.from('Gig').update({ ending: { ...(gig.ending || {}), support_reminded: row.hold_ends_at } }).eq('id', gig.id).eq('updated_at', gig.updated_at).select('*').maybeSingle();
    if (!marked) continue;
    const why = row.last_day ? 'This work is done and nobody has confirmed it. The hold on the card ends within a day, too soon for it to count by itself; after that nothing can be charged from it.'
      : 'The hold on the card ends within a day, and this task still waits for a decision. After that nothing can be charged from it.';
    const sent = await tellSupport(gig, why, { founder: true }).catch((err) => { logger.warn('Support was not told of a hold that ends', { gigId: gig.id, error: err.message }); return false; });
    if (sent) reminded += 1;
    // An email that didn't go out is sent by the next run.
    else await db.from('Gig').update({ ending: { ...marked.ending, support_reminded: null } }).eq('id', gig.id).eq('updated_at', marked.updated_at);
  }
  return { passed: passed?.length || 0, finished: agreed?.length || 0, reminded, lastDays };
}

module.exports = { REASONS, isOpen, hasStarted, waitsForSupport, viewFor, ask, answer, finish, decide, list, sweep };
