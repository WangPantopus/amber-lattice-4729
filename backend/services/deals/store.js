'use strict';

/**
 * The rows behind a deal's instruction: an AgentRule of kind `deal` (docs/product/deal-agent/02-pilot-contract.md, sections 8 and 9). Every change of
 * its terms raises `revision`, and every write names the revision it read, so a second device can't save over the first.
 *
 *   enabled                              it runs
 *   not enabled, paused_reason null      the person paused it
 *   not enabled, 'review'                Pantopus paused it (Pause all, or a switch that went off); the person reads it again first
 *   not enabled, 'ended' | 'fulfilled' | 'closed'   it is over
 *
 * A deal never comes back by itself: only the person's own confirmation (instructions.js) turns one on.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid } = require('../ai/assistantKit');

const KIND = 'deal';
const LIMIT = 5;
const OVER = ['ended', 'fulfilled', 'closed'];
// What is over stays in Off this long.
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const FIELDS = 'id, user_id, home_id, kind, summary, config, enabled, paused_reason, revision, ends_at, next_run_at, last_run_at, run_count, created_at, updated_at';

const isOver = (row) => !row.enabled && OVER.includes(row.paused_reason);
const stateOf = (row) => (row.enabled ? 'on' : isOver(row) ? 'over' : 'paused');

/** A person's deals, newest first; those over for a month are left out. Throws when unread. */
async function mine(userId) {
  const { data, error } = await supabaseAdmin.from('AgentRule').select(FIELDS).eq('user_id', userId).eq('kind', KIND)
    .order('created_at', { ascending: false }).limit(60);
  if (error) throw new Error(`Deals read failed: ${error.message}`);
  return (data || []).filter((row) => !isOver(row) || Date.parse(row.updated_at) > Date.now() - KEEP_MS);
}

/** One of this person's deals, or null: anyone else's doesn't exist. */
async function find(userId, id) {
  if (!isUuid(id)) return null;
  const { data, error } = await supabaseAdmin.from('AgentRule').select(FIELDS).eq('id', id).eq('user_id', userId).eq('kind', KIND).maybeSingle();
  if (error) throw new Error(`Deal read failed: ${error.message}`);
  return data;
}

/** The poster's deal for one task, or null. */
async function forGig(userId, gigId) {
  if (!isUuid(gigId)) return null;
  const { data, error } = await supabaseAdmin.from('AgentRule').select(FIELDS).eq('user_id', userId).eq('kind', KIND).eq('config->>gig_id', gigId).maybeSingle();
  if (error) throw new Error(`Deal read failed: ${error.message}`);
  return data;
}

/** The helper's own numbers: from their newest search, on or paused, else null. */
async function helperPrefs(userId) {
  const row = (await mine(userId)).find((one) => one.config?.role === 'helper' && !isOver(one)) || null;
  return row && row.config;
}

/** Changes a deal only while it is as it was read. The row, or null when something changed it meanwhile. */
async function change(row, fields) {
  const { data, error } = await supabaseAdmin.from('AgentRule').update({ ...fields, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('user_id', row.user_id).eq('revision', row.revision).eq('enabled', row.enabled).select(FIELDS).maybeSingle();
  if (error) throw new Error(`Deal change failed: ${error.message}`);
  return data;
}

/** Over, with why. It stays over: only a new confirmation starts it again. */
async function finish(row, reason) {
  const done = await change(row, { enabled: false, paused_reason: reason, next_run_at: null });
  if (done) logger.info('deals.finished', { ruleId: row.id, role: row.config?.role, reason });
  return done;
}

/** Pause all, and a switch that went off: every running deal waits for its owner to read it again. Throws when it can't be sure. */
async function suspendAll(userId) {
  const { data, error } = await supabaseAdmin.from('AgentRule').update({ enabled: false, paused_reason: 'review', updated_at: new Date().toISOString() })
    .eq('user_id', userId).eq('kind', KIND).eq('enabled', true).select('id');
  if (error) throw new Error(`Deals not paused: ${error.message}`);
  if (data?.length) logger.info('deals.suspended', { userId, count: data.length });
  return (data || []).length;
}

module.exports = { KIND, LIMIT, OVER, FIELDS, isOver, stateOf, mine, find, forGig, helperPrefs, change, finish, suspendAll };
