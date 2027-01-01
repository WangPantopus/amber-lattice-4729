'use strict';

/**
 * Where a request for a table is kept (docs/product/autopilot-v2/15-friends-and-plans-contract.md, sections 6 and 8): one
 * AgentRequest row (origin `nudge`, kind `table_ask`), the asker as its person and the café as its subject. Its id is made from the
 * person and their request number, so pressing twice asks once.
 *
 *   outcome: { state, location_id, zone, at, people, plan_id, answer_by, hold_until, offered, was_at, answered_at, answered_by, reminded_at,
 *     ran_out, instead: { id, at, held }, replaced_by, plan_was, kept_for }
 *
 * `ran_out`: the hold ended without an answer. `instead`: the table this one was asked for in place of, whose own row says `replaced_by`.
 * `plan_was`: how the plan stood when this was asked, and `kept_for`: the change of it for which they said "Keep it"; both only as a
 * fingerprint, never the plan's time or place itself.
 *
 * `status` is `waiting` until nothing more can happen (`due_at` is the next moment something ends), then `done`. How it stands is
 * always read with the clock: a yes that comes a second too late is too late, whether or not the job has run.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { isFeatureEnabled } = require('../featureFlagService');
const { readByIds } = require('../businessMoney/shared');
const { idFrom } = require('../week/store');

const KIND = 'table_ask';
const SWITCH = 'table_requests';
const DAY_MS = 24 * 60 * 60 * 1000;
const FIELDS = 'id, user_id, subject, status, due_at, outcome, created_at, updated_at, closed_at';
// A table somebody counts on.
const HELD = ['held', 'other_time'];
const ACTIVE = ['asked', ...HELD, 'taken'];
const ENDED = ['said_no', 'no_answer', 'let_go', 'withdrawn', 'over'];

const isOn = (user) => isFeatureEnabled(SWITCH, user).catch(() => false);

const read = async (query) => {
  const { data, error } = await query;
  if (error) throw new Error(`Table requests read failed: ${error.message}`);
  return data || [];
};
const rows = () => supabaseAdmin.from('AgentRequest').select(FIELDS).eq('kind', KIND);

/** When the day of the table is over, where the café is (ms). */
const dayOver = (outcome) => DateTime.fromISO(outcome.at, { zone: outcome.zone }).endOf('day').toMillis();

/** How a request stands at this moment, whatever the job has written. */
function stateAt(row, now = Date.now()) {
  const { state, answer_by: answerBy, hold_until: holdUntil } = row.outcome;
  if (state === 'asked' && !(Date.parse(answerBy) > now)) return 'no_answer';
  if (HELD.includes(state) && !(Date.parse(holdUntil) > now)) return 'let_go';
  if (['taken', 'fell_through'].includes(state) && dayOver(row.outcome) <= now) return 'over';
  return state;
}

/** Whether a hold ended because nobody answered it, whether or not the job has written it. */
const ranOut = (row, now = Date.now()) => row.outcome.ran_out === true || (HELD.includes(row.outcome.state) && stateAt(row, now) === 'let_go');

/** The next moment something ends for a request in this state. */
function dueAt(outcome) {
  if (outcome.state === 'asked') return outcome.answer_by;
  return HELD.includes(outcome.state) ? outcome.hold_until : new Date(dayOver(outcome)).toISOString();
}

const requestId = (userId, clientRequestId) => idFrom(KIND, userId, String(clientRequestId).toLowerCase());

/** Writes the next step only while the request is as it was read. Answers the new row, or null when somebody was first. */
async function move(row, changes, now = Date.now()) {
  const outcome = { ...row.outcome, ...changes };
  const over = ENDED.includes(outcome.state);
  const at = new Date(now).toISOString();
  const [saved] = await read(supabaseAdmin.from('AgentRequest')
    .update({ outcome, status: over ? 'done' : 'waiting', due_at: over ? row.due_at : dueAt(outcome), closed_at: over ? at : null, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('kind', KIND).eq('status', 'waiting').eq('updated_at', row.updated_at).select(FIELDS));
  return saved || null;
}

const byId = async (id) => (await read(rows().eq('id', id).limit(1)))[0] || null;
/** Everything of this person's that still matters: what goes on, and what ended in the last day. */
const mine = async (userId, now = Date.now()) => read(rows().eq('user_id', userId)
  .or(`status.eq.waiting,closed_at.gte.${new Date(now - DAY_MS).toISOString()}`).order('created_at', { ascending: false }).limit(50));
/** The same for these cafés. */
const at = async (businessIds, now = Date.now()) => (await readByIds(businessIds, (ids) => rows().in('subject->>id', ids)
  .or(`status.eq.waiting,closed_at.gte.${new Date(now - DAY_MS).toISOString()}`).order('due_at', { ascending: true }).limit(500)));

/** What this person asked for in place of the table `id` and that still goes on: both are open only when asking again stopped halfway. */
const insteadOf = async (userId, id) => (await read(rows().eq('user_id', userId).eq('status', 'waiting').eq('outcome->instead->>id', id).order('created_at', { ascending: true }).limit(1)))[0] || null;

module.exports = { KIND, SWITCH, HELD, ACTIVE, ENDED, DAY_MS, FIELDS, isOn, read, rows, dayOver, stateAt, ranOut, dueAt, requestId, move, byId, insteadOf, mine, at };
