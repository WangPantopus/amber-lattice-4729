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
// "Repeat this" (services/deals/learn/repeats.js): it starts deals and is paused with them.
const REPEAT = 'deal_repeat';
const LIMIT = 5;
const OVER = ['ended', 'fulfilled', 'closed'];
// What is over stays in Off this long.
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
// Paused because a preference that had filled something in was forgotten (services/deals/learn).
const REVIEW_LINE = { forgot: 'You forgot what this was filled in from. Review it to start again.', source: 'You turned off what this was filled in from. Review it to start again.' };
const FIELDS = 'id, user_id, home_id, kind, summary, config, enabled, paused_reason, revision, ends_at, next_run_at, last_run_at, run_count, created_at, updated_at';

// Past its end it is over, whether or not the job has said so.
const isOver = (row) => (!row.enabled && OVER.includes(row.paused_reason)) || Date.parse(row.ends_at) <= Date.now();
const stateOf = (row) => (isOver(row) ? 'over' : row.enabled ? 'on' : 'paused');

/** A person's deals, newest first; those over for a month are left out. Throws when unread. */
async function mine(userId) {
  const { data, error } = await supabaseAdmin.from('AgentRule').select(FIELDS).eq('user_id', userId).eq('kind', KIND).is('config->>emptied', null)
    .order('enabled', { ascending: false }).order('created_at', { ascending: false }).limit(60);
  if (error) throw new Error(`Deals read failed: ${error.message}`);
  // What runs is never crowded out by what is over.
  return (data || []).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).filter((row) => !isOver(row) || Math.max(Date.parse(row.updated_at), Date.parse(row.ends_at)) > Date.now() - KEEP_MS);
}

/** One of this person's deals, or null: anyone else's doesn't exist. One that has left their list (`config.emptied`,
 * jobs/assistantAgentPurge.js) keeps no terms: it has no page, and a new instruction for the same task or item is written over it. */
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

/** The seller's deal for one listing, or null. */
async function forListing(userId, listingId) {
  if (!isUuid(listingId)) return null;
  const { data, error } = await supabaseAdmin.from('AgentRule').select(FIELDS).eq('user_id', userId).eq('kind', KIND).eq('config->>role', 'seller').eq('config->>listing_id', listingId).maybeSingle();
  if (error) throw new Error(`Deal read failed: ${error.message}`);
  return data;
}

/** The owner's deal for one private thing (items/private/goal.js), or null. */
async function forPrivate(userId, id) {
  if (!isUuid(id)) return null;
  const { data, error } = await supabaseAdmin.from('AgentRule').select(FIELDS).eq('user_id', userId).eq('kind', KIND).eq('config->>role', 'seller').eq('config->>private_id', id).maybeSingle();
  if (error) throw new Error(`Deal read failed: ${error.message}`);
  return data;
}

/** The helper's own numbers: from their newest search, on or paused, else null. */
async function helperPrefs(userId) {
  const row = (await mine(userId)).find((one) => one.config?.role === 'helper' && !isOver(one)) || null;
  return row && row.config;
}

/**
 * Changes a deal only while it is as it was read. The row, or null when something changed it meanwhile. Being paused or stopped is a new
 * revision too: an edit that was previewed before it can't start the deal again.
 */
async function change(row, fields) {
  const { data, error } = await supabaseAdmin.from('AgentRule').update({ ...fields, revision: row.revision + 1, updated_at: new Date().toISOString() })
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

/**
 * Pause all, and a switch that went off: every running deal waits for its owner to read it again. Throws when it can't be sure.
 * `roles`: only these, when it was the switch of one side (Gigs or items) that went off.
 */
async function suspendAll(userId, roles = null) {
  let count = 0;
  // One by one, each a new revision; one that changes meanwhile is read again.
  for (let round = 0; round < 5; round += 1) {
    let running = supabaseAdmin.from('AgentRule').select(FIELDS).eq('user_id', userId).in('kind', [KIND, REPEAT]).eq('enabled', true);
    if (roles) running = running.in('config->>role', roles);
    const { data, error } = await running.limit(60);
    if (error) throw new Error(`Deals not paused: ${error.message}`);
    if (!data?.length) {
      if (count) logger.info('deals.suspended', { userId, count });
      return count;
    }
    for (const row of data) if (await change(row, { enabled: false, paused_reason: 'review' })) count += 1;
  }
  throw new Error('Deals not paused: they kept changing');
}

module.exports = { KIND, LIMIT, OVER, KEEP_MS, FIELDS, REVIEW_LINE, isOver, stateOf, mine, find, forGig, forListing, forPrivate, helperPrefs, change, finish, suspendAll };
