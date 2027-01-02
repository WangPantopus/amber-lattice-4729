'use strict';

/**
 * A new time for a booked task (the founder's rule of December 27, 2026): the poster suggests it, and it counts once the helper
 * says yes. Until then, and after a no or no answer, the old time stands everywhere: for a no-show, "Please start", the
 * reminders and the helper's calendar. One suggestion at a time; it ends by itself at the old start. It stands as a
 * "GigChangeOrder" of the kind `new_time`; the database changes the order, the task and the offer's hours together
 * (suggest_gig_new_time, answer_gig_new_time). Without an agreed time, the first one both say yes to is the agreed time.
 */

const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { timeWords } = require('./gigConfirm');
const { agreedStartOf } = require('./gigAgreedStart');
const { holdEnds, lastDay, dollars } = require('./gigHold');

const TYPE = 'new_time';
const fail = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const REFUSED = {
  NOT_FOUND: ['This task or suggestion could not be found.', 404],
  FORBIDDEN: ['Only the poster can suggest a new time, and only the helper can answer it.', 403],
  NOT_BOOKED: ['A new time can be suggested once somebody is booked, and until the work starts.'],
  STARTED: ['The time you agreed on has come. A new one can’t be suggested any more.'],
  PAST: ['Choose a time that is still ahead.', 400],
  SAME: ['That is the time you agreed on already.'],
  ANSWERED: ['This suggestion was answered or changed meanwhile. Look at the task again.'],
  CALLED_OFF: ['Something about this task is still being settled, so its time can’t change right now.'],
  OVER: ['This suggestion is over. The task stays as it was.'],
};
async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  // Two people of a business in the same moment: the other one's suggestion stands.
  if (error?.code === '23505') throw fail('ANSWERED', REFUSED.ANSWERED[0]);
  if (error || !data) throw fail('NEW_TIME_NOT_SAVED', 'This couldn’t be saved. Please try again.', 503);
  if (data.error) { const [message, status] = REFUSED[data.error] || REFUSED.OVER; throw fail(data.error, message, status); }
  return data;
}

/**
 * Called off, and the bank hasn't answered yet (gigStopService.js): no new time can be agreed on meanwhile, or they'd agree on a task that ends, perhaps with a fee.
 * Only the two sides are told; anybody else is refused by the database as before.
 */
async function notCalledOff(gig, actor) {
  const side = gig && await require('./gigSides').sideOf(gig, actor.id);
  if (!side?.isPoster && !side?.isWorker) return;
  const gigId = gig.id;
  const { data, error } = await db.from('GigStopRequest').select('id').eq('gig_id', gigId).neq('state', 'completed').limit(1).maybeSingle();
  if (error) throw fail('NEW_TIME_NOT_SAVED', 'This couldn’t be saved. Please try again.', 503);
  if (data) throw fail('CALLED_OFF', REFUSED.CALLED_OFF[0]);
}

const nameOf = (id, fallback, reader) => require('../utils/listingCreatorIdentity').loadTaskPersonName(id, fallback, reader);
const helperName = (gig) => nameOf(gig.accepted_by, 'Your helper', gig.user_id);
const posterName = (gig) => nameOf(gig.user_id, 'The poster', gig.accepted_by);
const titleOf = (gig) => `“${gig.title || 'your task'}”`;
const stays = (old) => (old ? `The task stays on ${timeWords(old)}.` : 'No time is agreed yet.');
const isBooked = (gig) => gig?.status === 'assigned' && Boolean(gig.accepted_by) && !gig.started_at;
/** Until when it can be answered, as public.gig_new_time_ends says it. */
const endsAt = (order, old) => new Date(Math.min(Date.parse(order.proposed_start), old ? Date.parse(old) : Infinity)).toISOString();
const isOpen = (order, gig, old, now = Date.now()) => order?.status === 'pending' && isBooked(gig)
  && Date.parse(order.created_at) >= Date.parse(gig.accepted_at) && Date.parse(endsAt(order, old)) > now;

/** The newest suggestion of this booking, open or answered; null without one. */
async function latest(gig) {
  const { data, error } = await db.from('GigChangeOrder').select('*').eq('gig_id', gig.id).eq('type', TYPE)
    .gte('created_at', gig.accepted_at).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`The suggested time could not be read: ${error.message}`);
  return data;
}

/** What the helper is asked, on the page, in the notice and in an older app's list of changes. The note passes only where words pass. */
const askedLine = (order, old, poster) => `${poster} suggests ${timeWords(order.proposed_start)}${old ? ` instead of ${timeWords(old)}` : ''}.`;
const noteOf = async (order, gig) => (order.description && (await require('./blockedTasks').wordsPass(gig)) ? ` “${order.description}”` : '');

/** What the poster reads before they send it: what stands meanwhile, and what a later time means for the money on their card. */
const ruleOf = (old, hold) => `${old ? 'The time you agreed on stands until they say yes.' : 'It counts once they say yes.'}${hold
  ? ` The hold on your card lasts until ${hold.day}. If the new time is later, we ask you to hold ${hold.amount} again near the day.` : ''}`;
/** The poster's card hold on this task, while it lasts: when it ends, its last day and the amount in words. */
async function holdOf(gig) {
  if (!gig.payment_id) return null;
  const { data, error } = await db.from('Payment').select('payment_status, authorization_expires_at, amount_total').eq('id', gig.payment_id).maybeSingle();
  if (error) throw new Error(`The hold could not be read: ${error.message}`);
  const ends = holdEnds(data);
  return ends > Date.now() ? { ends, day: lastDay(ends), amount: dollars(data.amount_total) } : null;
}

/** What the helper reads before they say yes to a day that the poster's card hold doesn't reach. Unread, the question is asked without it. */
async function holdShort(gig, order, poster) {
  const hold = await holdOf(gig).catch((err) => { logger.warn('A hold was not read for its helper', { gigId: gig.id, error: err.message }); return null; });
  return hold && Date.parse(order.proposed_start) > hold.ends
    ? ` The hold on ${poster}’s card lasts until ${hold.day}, before the new time. We ask ${poster} to hold the money again near it.` : '';
}

/**
 * What one side of a booked task reads about its time, and what they can do; null when there is nothing.
 * @param {object} gig     the task's row
 * @param {boolean} worker is the reader the helper
 */
async function viewFor(gig, { worker }) {
  if (!isBooked(gig)) return null;
  const old = await agreedStartOf(gig);
  const order = await latest(gig);
  if (isOpen(order, gig, old)) {
    const until = endsAt(order, old);
    const base = { id: order.id, state: 'asked', start: order.proposed_start, old_start: old, answer_by: until };
    if (worker) {
      const poster = await posterName(gig);
      return { ...base, mine: false, can: ['yes', 'no'],
        line: `${askedLine(order, old, poster)}${await noteOf(order, gig)} ${old ? `Until you say yes, ${timeWords(old)} stands.` : 'It counts once you say yes.'}${await holdShort(gig, order, poster)}` };
    }
    const hold = await holdOf(gig);
    const outlasts = hold && Date.parse(order.proposed_start) > hold.ends;
    return { ...base, mine: true, can: ['suggest', 'withdraw'], rule: ruleOf(old, hold),
      line: `You suggested ${timeWords(order.proposed_start)} to ${await helperName(gig)}. ${old ? `${timeWords(old)} stands until they say yes.` : 'It counts once they say yes.'}${outlasts ? ` The hold on your card lasts until ${hold.day}, so for that time we ask you to hold ${hold.amount} again near the day.` : ''}` };
  }
  if (worker || (old && Date.parse(old) <= Date.now())) return null;
  const answered = { rejected: 'no', withdrawn: order?.rejection_reason === 'no_answer' ? 'no_answer' : null }[order?.status] || null;
  return { id: null, state: answered || 'none', mine: true, start: null, old_start: old, answer_by: null, can: ['suggest'], rule: ruleOf(old, await holdOf(gig)),
    line: !answered ? null : `${await helperName(gig)} ${answered === 'no' ? `can’t on ${timeWords(order.proposed_start)}` : 'didn’t answer your suggestion'}. ${stays(old)}` };
}

const quietly = (gigId, work) => work.catch((err) => logger.warn('Something after a new time was not done', { gigId, error: err.message }));
/** One side hears it: the helper, or the poster and for a business its team. */
async function tell(gig, order, side, key, { title, body }) {
  const notice = { type: 'gig_new_time', icon: '🗓️', link: `/gigs/${gig.id}`, title, body,
    metadata: { gig_id: gig.id, change_order_id: order.id, proposed_start: order.proposed_start }, idempotencyKey: `gig-new-time:${order.id}:${key}` };
  if (side === 'worker') await require('./notificationService').createNotification({ ...notice, userId: gig.accepted_by });
  else await require('./gigSides').tellPoster(gig, notice, { actorId: gig.accepted_by });
}

async function suggest({ gigId, actor, start, note }) {
  const at = new Date(start || NaN);
  if (Number.isNaN(at.getTime())) throw fail('PAST', REFUSED.PAST[0], 400);
  // Of a booking that Pantopus made by itself: not before its helper has read the address, with time to come (21-hiring-hold-contract.md, section 10).
  const { data: booked, error: unread } = await db.from('Gig').select('*').eq('id', gigId).maybeSingle();
  if (unread) throw fail('NEW_TIME_NOT_SAVED', 'This couldn’t be saved. Please try again.', 503);
  const soon = booked?.user_id === actor.id ? await require('./deals/spend/taskBooking').moveRefusal(booked, at.getTime()) : null;
  if (soon) throw fail(soon.code, soon.error);
  await notCalledOff(booked, actor);
  const { gig, order, first } = await rpc('suggest_gig_new_time', { p_gig_id: gigId, p_actor_id: actor.id, p_start: at.toISOString(), p_note: note || null });
  if (first) {
    const old = await agreedStartOf(gig);
    await quietly(gigId, (async () => { const poster = await posterName(gig); return tell(gig, order, 'worker', 'asked', { title: `A new time for ${titleOf(gig)}?`,
      body: `${askedLine(order, old, poster)}${await noteOf(order, gig)}${await holdShort(gig, order, poster)} Say yes or no on the task.` }); })());
  }
  return gig;
}

/** @param {'yes'|'no'|'withdraw'} answer */
async function answer({ gigId, orderId, actor, answer: what }) {
  const { data: before, error: unread } = await db.from('Gig').select('*').eq('id', gigId).maybeSingle();
  if (unread) throw fail('NEW_TIME_NOT_SAVED', 'This couldn’t be saved. Please try again.', 503);
  const old = before ? await agreedStartOf(before) : null;
  if (what === 'yes') await notCalledOff(before, actor);
  const { gig, order, first } = await rpc('answer_gig_new_time', { p_gig_id: gigId, p_order_id: orderId, p_actor_id: actor.id, p_answer: what });
  // A private visit that was too far ahead for a hold, and is within a day now.
  if (first && what === 'yes') await quietly(gigId, require('./gig/bookAgain').holdMoved(gig));
  if (first) {
    const start = timeWords(order.proposed_start);
    if (what === 'withdraw') {
      await quietly(gigId, (async () => tell(gig, order, 'worker', 'withdrawn', { title: `${titleOf(gig)}: no new time`, body: `${await posterName(gig)} took back the suggestion of ${start}. ${stays(old)}` }))());
    } else {
      await quietly(gigId, (async () => { const name = await helperName(gig); return tell(gig, order, 'owner', what, what === 'yes'
        ? { title: `${name} says yes: ${titleOf(gig)} is on ${start}`, body: 'The new time counts for both of you from now on.' }
        : { title: `${name} can’t then: ${titleOf(gig)}`, body: `${start} doesn’t work for them. ${stays(old)} You can suggest another time, or call the task off by the usual rules.` }); })());
    }
    if (what === 'yes') require('./liveCards').followTask(gig.id, 'status-change');
  }
  return { gig, order };
}

/** What the clock does: a suggestion that nobody answered in time is over, and the poster reads that the old time stays. */
async function sweep() {
  const { data: ended, error } = await db.rpc('end_gig_new_times', { p_limit: 100 });
  if (error) throw new Error(`Suggested times could not be ended: ${error.message}`);
  for (const order of ended || []) {
    if (order.rejection_reason !== 'no_answer') continue;
    await quietly(order.gig_id, (async () => {
      const { data: gig } = await db.from('Gig').select('*').eq('id', order.gig_id).maybeSingle();
      if (gig) await tell(gig, order, 'owner', 'no_answer', { title: `No answer about a new time for ${titleOf(gig)}`, body: `${await helperName(gig)} didn’t answer your suggestion of ${timeWords(order.proposed_start)}. ${stays(await agreedStartOf(gig))}` });
    })());
  }
  return { ended: ended?.length || 0 };
}

/** The open suggestions that wait for this helper, for Today. */
async function waitingFor(userId, now = Date.now()) {
  const { data, error } = await db.from('GigChangeOrder').select('*, gig:Gig!inner(*)').eq('type', TYPE).eq('status', 'pending')
    .eq('gig.accepted_by', userId).eq('gig.status', 'assigned').gt('proposed_start', new Date(now).toISOString()).order('created_at', { ascending: true }).limit(10);
  if (error) throw new Error(`Suggested times could not be read: ${error.message}`);
  const rows = await Promise.all((data || []).map(async ({ gig, ...order }) => {
    const old = await agreedStartOf(gig);
    return isOpen(order, gig, old, now) ? { id: order.id, gig_id: gig.id, title: gig.title || 'A task', name: await posterName(gig), start: order.proposed_start, old, until: endsAt(order, old) } : null;
  }));
  return rows.filter(Boolean);
}

/** In a list of changes, for apps that don't know this kind: the time in words, with the note where words pass. */
const asChange = async (order, gig) => ({ ...order, description: `New time: ${timeWords(order.proposed_start)}${await noteOf(order, gig)}` });

module.exports = { TYPE, viewFor, suggest, answer, sweep, waitingFor, asChange };
