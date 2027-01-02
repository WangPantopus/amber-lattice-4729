'use strict';

/**
 * Shows a new public task to the businesses that asked for such work (localRequests.js), once its Undo is over.
 *
 * publication.js decides whether the task is an ordinary public one. The database decides, under locks, who is written
 * down and how many (reserve_task_leads): at most 12 businesses for a task and 3 tasks a day for a business. Nobody is
 * told by this: the task is in the business's own list when its team looks. A business that paused Pantopus's help
 * (ai/businessPause.js) is shown nothing new, and nothing is made up for afterwards. Never throws, and never holds up a post.
 */

const { setTimeout: delay } = require('node:timers/promises');
const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const local = require('./localRequests');
const { distanceOf } = require('../dispatch/candidates');
const { businessPaused } = require('../ai/businessPause');

const MOST = 12;
const LOOKED_AT = 60;
// A few more than can be shown, for those who reached their own limit a moment ago.
const SPARE = 12;

async function fits({ business_user_id: id, rev, on_by: onBy }, task, work, posterId) {
  const profile = await local.profileOf(id);
  const choice = local.choiceOf(profile);
  return choice.on && choice.rev === rev && !local.pausedNow(choice) && local.wants(choice, work, task)
    && await local.isOn(onBy) && !(await businessPaused(id)) && await local.stillAllowed(id, choice)
    && local.mayHave(id, profile, task, work, posterId);
}

/** Answers the businesses it was shown to now. */
async function matchTask(gigId, posterId) {
  if (!(await local.isOn(posterId))) return [];
  const task = await require('./publication').inquiryTask(gigId, posterId);
  const work = task && local.workOf(task);
  if (!work) return [];
  const { data: near, error } = await db.rpc('task_lead_candidates', {
    p_gig_id: gigId, p_kind: work.key, p_lat: task.point.latitude, p_lon: task.point.longitude, p_limit: LOOKED_AT,
  });
  if (error) throw error;
  const chosen = [];
  for (let i = 0; i < near.length && chosen.length < MOST + SPARE; i += 6) {
    const some = near.slice(i, i + 6);
    const good = await Promise.all(some.map((one) => fits(one, task, work, posterId).catch((err) => {
      logger.warn('businessLeads.unchecked', { businessId: one.business_user_id, error: err.message });
      return false;
    })));
    chosen.push(...some.filter((_, n) => good[n]));
  }
  if (!chosen.length || !(await task.current())) return [];
  const { data, error: unwritten } = await db.rpc('reserve_task_leads', {
    p_gig_id: gigId, p_scope_version: task.scopeVersion, p_updated_at: task.updatedAt,
    p_businesses: chosen.map((one) => one.business_user_id), p_revs: chosen.map((one) => one.rev),
    // Kept together on the line: the location the distance was measured from, and the distance as it is said. A database
    // that doesn't name the location yet (before 20261231130736) doesn't take them either.
    ...(chosen.every((one) => one.location_id) && {
      p_locations: chosen.map((one) => one.location_id), p_miles: chosen.map((one) => distanceOf(one.distance_m).miles),
    }),
  });
  if (unwritten) throw unwritten;
  return data || [];
}

async function showToBusinesses(post) {
  try {
    if (!post?.id || !post.user_id) return [];
    const ends = post.undo_expires_at ? Date.parse(post.undo_expires_at) : 0;
    if (!(await local.isOn(post.user_id))) return [];
    const left = ends - Date.now();
    if (!Number.isFinite(left) || left > 24 * 60 * 60 * 1000) return [];
    if (left >= 0) await delay(left + 250, undefined, { ref: false });
    return await matchTask(post.id, post.user_id);
  } catch (err) {
    logger.error('businessLeads.failed', { gigId: post?.id, error: err.message });
    return [];
  }
}

module.exports = { showToBusinesses, matchTask };
