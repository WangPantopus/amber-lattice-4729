'use strict';

/**
 * "Pause all" on Taken care of (docs/product/autopilot-v2/10-first-part-contract.md, section 5): one time on the person's
 * preferences row (`autopilot_paused_at`). While it is set, nothing Pantopus does for them on its own runs: weekly plans,
 * plans set to repeat, pickup reminders they set for someone at home, reminders to order again, check-backs, plan alerts and
 * alerts for new tasks (savedSearchAlertService.js, which keeps nothing to send later). Briefings and
 * suggestions have their own switches and go on.
 *
 * The jobs leave paused people out in their own query of what is due (`dueRows`), so a paused person's rows never fill a
 * batch and hold up everyone else, and ask again right before they act (`isPaused`). Resuming works out every next time
 * again before it lifts the pause, so nothing that came due meanwhile goes out late.
 *
 * A deal (services/deals) is different: pausing suspends each one, and only the person's own review starts it again.
 *
 * Turning the switch `taken_care_of` off for a person ends their pause the same way, at the jobs' next run: without the page
 * they would have nowhere to resume.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getFlag, isFeatureEnabled, _flagAllowsUser } = require('../featureFlagService');

const SWITCH = 'taken_care_of';
const PREFS = 'UserNotificationPreferences';

/** When the person paused everything, or null. Throws when it can't be read: a job must not take that for "not paused". */
async function pausedAt(userId) {
  const { data, error } = await supabaseAdmin.from(PREFS).select('autopilot_paused_at').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`Pause read failed: ${error.message}`);
  return data?.autopilot_paused_at || null;
}

const isPaused = async (userId) => Boolean(await pausedAt(userId));

/** Who of these people has paused. Throws when it can't be read. */
async function pausedAmong(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!ids.length) return new Set();
  const { data, error } = await supabaseAdmin.from(PREFS).select('user_id').in('user_id', ids).not('autopilot_paused_at', 'is', null);
  if (error) throw new Error(`Pauses read failed: ${error.message}`);
  return new Set((data || []).map((row) => String(row.user_id)));
}

// ─── For the jobs ──────────────────────────────────────────────────────────

/** Ends the pause of anyone the switch is off for. A switch that can't be read ends nobody's. */
async function endWhereSwitchedOff() {
  const flag = await getFlag(SWITCH, { orThrow: true }).catch(() => undefined);
  if (flag === undefined || flag?.enabled_globally) return;
  const { data, error } = await supabaseAdmin.from(PREFS).select('user_id, person:user_id(id, role)')
    .not('autopilot_paused_at', 'is', null).order('autopilot_paused_at', { ascending: true }).limit(1000);
  if (error) throw new Error(`Pauses read failed: ${error.message}`);
  for (const row of data || []) {
    if (_flagAllowsUser(flag, row.person)) continue;
    try {
      await resume(row.user_id);
      logger.info('pauses.ended_with_the_switch', { userId: row.user_id });
    } catch (err) {
      logger.warn('pauses.end_failed', { userId: row.user_id, error: err.message });
    }
  }
}

/**
 * The rows a job may act on, paused people's left out by the database, before the job's own limit.
 * @param {string} person  The column that names whose row it is (`user_id`, `host_user_id`).
 * @param {(select: (fields: string) => string) => object} build  The job's query; it passes its columns through `select`.
 * @returns {Promise<{ data: object[]|null, error: object|null }>} as the query answers
 */
async function dueRows(person, build) {
  await endWhereSwitchedOff();
  const { data: anyone, error: unread } = await supabaseAdmin.from(PREFS).select('user_id').not('autopilot_paused_at', 'is', null).limit(1);
  if (unread) return { data: null, error: unread };
  // Nobody is paused, as while the switch is off: the job's own query, unchanged.
  if (!anyone || !anyone.length) return build((fields) => fields);
  const { data, error } = await build((fields) => `${fields}, pause_owner:${person}!inner(id, paused:${PREFS}(user_id))`)
    .not('pause_owner.paused.autopilot_paused_at', 'is', null).is('pause_owner.paused', null);
  return { data: data ? data.map(({ pause_owner: _owner, ...row }) => row) : data, error };
}

// ─── The person's own tap ──────────────────────────────────────────────────

/** Pause everything. Pausing again keeps the first time. */
async function pause(userId, now = new Date()) {
  // Deals stop one by one first: they wait for their own review, whatever ends this pause. Not sure that they did: not paused, and the person
  // hears that it didn't work.
  await require('../deals/store').suspendAll(userId);
  await markPaused(userId, now);
}

async function markPaused(userId, now) {
  const at = now.toISOString();
  const mark = async () => {
    const { data, error } = await supabaseAdmin.from(PREFS).update({ autopilot_paused_at: at, updated_at: at })
      .eq('user_id', userId).is('autopilot_paused_at', null).select('user_id');
    if (error) throw new Error(`Pause failed: ${error.message}`);
    return Boolean(data && data.length);
  };
  if (await mark()) return;
  if (await pausedAt(userId)) return;
  // No row yet: as PUT /api/hub/preferences creates one, both briefings on. One created meanwhile keeps its choices.
  const { error } = await supabaseAdmin.from(PREFS).upsert({
    user_id: userId, daily_briefing_enabled: true, evening_briefing_enabled: true, autopilot_paused_at: at,
  }, { onConflict: 'user_id', ignoreDuplicates: true });
  if (error) throw new Error(`Pause failed: ${error.message}`);
  await mark();
}

/**
 * Resume everything, sending nothing late: a check-back that came due meanwhile closes unsent, a reminder to order again goes on with its next date, a rule's next time is
 * worked out from now, a plan alert starts with plans posted from now on, a series that ran out ends without a notice, and
 * what still waited for quiet hours to end is dropped.
 * All of that comes first, so a failure leaves the person paused and the tap can be made again.
 */
async function resume(userId, now = new Date()) {
  if (!(await isPaused(userId))) return;
  // First, so that one turned on in between can't start by this.
  await require('../deals/store').suspendAll(userId);
  await require('./followUps').closeMissed(userId, now);
  await require('./orderReminders').goOnAfterPause(userId, now);
  await require('./rules').restartAfterPause(userId, now.getTime());
  await require('./memory').alertsStartFrom(userId, now);
  await require('../plans/planSeries').closeFinished(userId, now.getTime());
  await require('./nudges/engine').dropHeldAfterPause(userId);
  const { error } = await supabaseAdmin.from(PREFS).update({ autopilot_paused_at: null, updated_at: new Date().toISOString() }).eq('user_id', userId);
  if (error) throw new Error(`Resume failed: ${error.message}`);
}

/** What the routes that turn something on add to their answer while everything is paused: { paused: true }, else nothing. */
async function pausedNote(user) {
  try {
    return (await isFeatureEnabled(SWITCH, user)) && (await isPaused(user.id)) ? { paused: true } : {};
  } catch (err) {
    logger.warn('pauses.note_failed', { userId: user.id, error: err.message });
    return {};
  }
}

module.exports = { SWITCH, pausedAt, isPaused, pausedAmong, dueRows, pause, resume, pausedNote };
