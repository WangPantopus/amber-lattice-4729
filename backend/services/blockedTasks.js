'use strict';

/**
 * Two people who have a task together, and one of them blocks the other (the founder's rule of December 27, 2026): their
 * messages stop at once (direct_message_block_admission), so do notes on the task (wordsPass), and whoever blocked is offered a way out of the task. Before the
 * start the poster calls it off with its usual terms, or the helper lets it go; after the start it ends by agreement
 * (services/gigEnding.js). The other side isn't told of the block. Nothing happens to the task by itself.
 */

const db = require('../config/supabaseAdmin');
const { hasBlocked, isBlocked } = require('./blockService');
const { hasStarted, isOpen } = require('./gigEnding');

const COLUMNS = 'id, title, status, user_id, accepted_by, worker_completed_at, owner_confirmed_at, ending';

/** What the one who blocked can do about a task; null when it is over. `step`: call_off | leave | end | open (it is being ended already). */
function wayOut(gig, blockerId, name) {
  const poster = String(gig.user_id) === String(blockerId);
  const title = `“${gig.title || 'your task'}”`;
  if (gig.status === 'assigned') {
    return poster
      ? { step: 'call_off', label: 'Call the task off', line: `You blocked ${name}, and they’re still the helper for ${title}. Neither of you can write about it any more. You can call the task off; you see any fee first.` }
      : { step: 'leave', label: 'Let the task go', line: `You blocked ${name}, and you’re still the helper for ${title}. Neither of you can write about it any more. You can let the task go; that costs nothing.` };
  }
  if (!hasStarted(gig)) return null;
  return isOpen(gig) ? { step: 'open', label: 'See the task', line: `You blocked ${name}. ${title} is being ended already.` }
    : { step: 'end', label: 'End the task', line: `You blocked ${name}, and ${title} has started. Neither of you can write about it any more. You can suggest ending it; if ${name} doesn’t agree, support decides.` };
}

/** The tasks two people still have together, with the way out of each, for the one who has just blocked the other. */
async function after(blockerId, blockedId) {
  const pair = (poster, helper) => `and(user_id.eq.${poster},accepted_by.eq.${helper})`;
  const { data: gigs, error } = await db.from('Gig').select(COLUMNS).in('status', ['assigned', 'in_progress', 'completed']).is('owner_confirmed_at', null)
    .or(`${pair(blockerId, blockedId)},${pair(blockedId, blockerId)}`).order('accepted_at', { ascending: false }).limit(20);
  if (error) throw new Error(`Tasks between the two could not be read: ${error.message}`);
  if (!gigs?.length) return [];
  const name = await require('../utils/listingCreatorIdentity').loadTaskPersonName(blockedId, 'them', blockerId);
  const tasks = gigs.map((gig) => ({ gig, way: wayOut(gig, blockerId, name) })).filter(({ way }) => way);
  for (const { gig, way } of tasks) {
    // For an app that doesn't ask at once: the way out waits among the notices.
    await require('./notificationService').createNotification({ userId: blockerId, type: 'gig_ending', icon: 'ℹ️', link: `/gigs/${gig.id}`,
      title: `You still have a task with ${name}`, body: way.line, metadata: { gig_id: gig.id, reminder: 'blocked' }, sendPush: false, idempotencyKey: `gig-blocked:${gig.id}:${blockerId}` });
  }
  return tasks.map(({ gig, way }) => ({ id: gig.id, title: gig.title || 'A task', ...way }));
}

/** On the task's page, for the reader who blocked the other side; null for everybody else, the blocked one included. */
async function onTask(gig, readerId) {
  const other = String(gig.user_id) === String(readerId) ? gig.accepted_by : String(gig.accepted_by) === String(readerId) ? gig.user_id : null;
  if (!other || !(await hasBlocked(readerId, other))) return null;
  return wayOut(gig, readerId, await require('../utils/listingCreatorIdentity').loadTaskPersonName(other, 'them', readerId));
}

/**
 * Whether what one of the two writes about their task may reach the other. Across a block what they do still counts (running
 * late, a change, ending it), their own words don't; support reads them. Not known counts as no. The helper's note with
 * finished work does pass: it is the proof that the poster judges the work by.
 */
async function wordsPass(gig) {
  try { return !(await isBlocked(gig.user_id, gig.accepted_by)); } catch { return false; }
}

/** Why a task was called off, as `readerId` may read it: across a block "other" stays, the words after it don't. */
async function reasonFor(gig, readerId) {
  const reason = gig.cancellation_reason;
  const wroteIt = String(gig.cancelled_by) === String(readerId);
  return wroteIt || !String(reason || '').startsWith('other: ') || (await wordsPass(gig)) ? reason : 'other';
}

module.exports = { after, onTask, wordsPass, reasonFor };
