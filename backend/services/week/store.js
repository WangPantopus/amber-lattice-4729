'use strict';

/**
 * Where a person's week is kept: one AgentRequest row of kind `your_week` (origin `nudge`), its jobs and what was done with
 * each in `outcome`. Its id is made from the person, the home and the Sunday, so two phones that ask at once get one week.
 *
 *   outcome: { sunday, unfinished?, tried_at?, not_now?, mine: [question ids], added: { id, at } | null, shown: [jobs], asked?,
 *              rows: [{ id, job, title, reason, date, outdoor, state: open|added|left_out, tries, task_id? }] }
 *
 * `shown`: the jobs that could still be added when the person last saw the week, on Today or on its page; `asked`: it had a question.
 *
 * And who at home is adding, or has added, one job in one week: a row of kind `house_job` whose id is the home's, the week's and the
 * job's (`claim`). The database keeps one of each, so two people who tap at the same moment make one task.
 *
 *   outcome: { sunday, job, task_id? }
 *
 * Deleted after 90 days (jobs/assistantAgentPurge.js) and with the account.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');

const KIND = 'your_week';
const FIELDS = 'id, user_id, home_id, outcome, created_at, updated_at';

/** The same words always make the same id. */
function idFrom(...parts) {
  const hex = crypto.createHash('sha256').update(parts.join(':')).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), `5${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-');
}
const weekId = (userId, homeId, sunday) => idFrom(KIND, userId, homeId, sunday);

/** The person's own week, or null. Throws on a failed read. */
async function read(userId, id) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select(FIELDS)
    .eq('id', id).eq('user_id', userId).eq('kind', KIND).maybeSingle();
  if (error) throw new Error(`Week read failed: ${error.message}`);
  return data;
}

/** Keeps a new week; when another phone's came first, that one is the answer. */
async function keep({ id, userId, homeId, outcome }) {
  const at = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from('AgentRequest').insert({
    id, user_id: userId, home_id: homeId, origin: 'nudge', kind: KIND, status: 'done', subject: { type: 'home', id: homeId },
    outcome, created_at: at, updated_at: at, closed_at: at,
  }).select(FIELDS).single();
  if (error?.code === '23505') return read(userId, id);
  if (error) throw new Error(`Week save failed: ${error.message}`);
  return data;
}

/**
 * Changes a week from what it is now. `change(outcome)` answers the new one, or null to leave it; it runs again when something
 * else changed the week meanwhile, unless one try is enough (`tries`).
 */
async function change(userId, id, change_, { tries = 5 } = {}) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const now = await read(userId, id);
    if (!now) return null;
    const outcome = change_(structuredClone(now.outcome));
    if (!outcome) return now;
    const { data, error } = await supabaseAdmin.from('AgentRequest').update({ outcome, updated_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', userId).eq('updated_at', now.updated_at).select(FIELDS);
    if (error) throw new Error(`Week save failed: ${error.message}`);
    if (data?.length) return data[0];
  }
  throw new Error('The week kept changing while it was saved');
}

/**
 * This person's weeks for this home since `since` in which they were shown a job they could add, newest first:
 * [{ sunday, jobs: [{ job, added }] }]. One an app can't open, or whose jobs somebody at home had added, wasn't passed over.
 */
async function weeksSince(userId, homeId, since, exceptId) {
  const { data, error } = await supabaseAdmin.from('AgentRequest').select('id, outcome')
    .eq('user_id', userId).eq('kind', KIND).eq('home_id', homeId).gte('created_at', since).limit(60);
  if (error) throw new Error(`Earlier weeks read failed: ${error.message}`);
  const jobsOf = (outcome) => (outcome.rows || []).filter((one) => one.state === 'added' || (outcome.shown || []).includes(one.job));
  return (data || []).filter((row) => row.id !== exceptId && jobsOf(row.outcome || {}).length)
    .map(({ outcome }) => ({ sunday: outcome.sunday, jobs: jobsOf(outcome).map((one) => ({ job: one.job, added: one.state === 'added' })) }))
    .sort((a, b) => (a.sunday < b.sunday ? 1 : -1));
}

// ─── One job, one task, whoever adds it ────────────────────────────────────

const JOB_KIND = 'house_job';
// Somebody's tap takes far less; after this its claim was left behind.
const CLAIM_MS = 60 * 1000;
const claimId = ({ homeId, sunday, job }) => idFrom(JOB_KIND, homeId, sunday, job);

/** Says that this person adds the job: { mine: true }, or somebody else's claim: { mine: false, taskId, stale, row }. */
async function claim(what, userId) {
  const id = claimId(what);
  const at = new Date().toISOString();
  const { error } = await supabaseAdmin.from('AgentRequest').insert({
    id, user_id: userId, home_id: what.homeId, origin: 'nudge', kind: JOB_KIND, status: 'done', subject: { type: 'home', id: what.homeId },
    outcome: { sunday: what.sunday, job: what.job }, created_at: at, updated_at: at, closed_at: at,
  });
  if (!error) return { mine: true };
  if (error.code !== '23505') throw new Error(`Job claim failed: ${error.message}`);
  const { data: row, error: readError } = await supabaseAdmin.from('AgentRequest').select(FIELDS).eq('id', id).maybeSingle();
  if (readError) throw new Error(`Job claim read failed: ${readError.message}`);
  // Given up between the two: the next look claims it.
  if (!row) return { mine: false, taskId: null, stale: false, row: null };
  if (String(row.user_id) === String(userId)) return { mine: true };
  return { mine: false, taskId: row.outcome.task_id || null, stale: Date.now() - Date.parse(row.updated_at) > CLAIM_MS, row };
}

/** Takes over a claim that has no task any more. False when somebody else was quicker. */
async function takeOver({ row }, userId) {
  const { data, error } = await supabaseAdmin.from('AgentRequest')
    .update({ user_id: userId, outcome: { sunday: row.outcome.sunday, job: row.outcome.job }, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('updated_at', row.updated_at).select('id');
  if (error) throw new Error(`Job claim failed: ${error.message}`);
  return data.length > 0;
}

/** The claim's task was made. */
async function claimed(what, userId, taskId) {
  const { error } = await supabaseAdmin.from('AgentRequest')
    .update({ outcome: { sunday: what.sunday, job: what.job, task_id: taskId }, updated_at: new Date().toISOString() }).eq('id', claimId(what)).eq('user_id', userId);
  if (error) throw new Error(`Job claim save failed: ${error.message}`);
}

/** Gives the claim up: no task was made (`unmade`), or it was undone. */
async function giveUp(what, userId, { unmade = false } = {}) {
  let query = supabaseAdmin.from('AgentRequest').delete().eq('id', claimId(what)).eq('user_id', userId);
  if (unmade) query = query.is('outcome->>task_id', null);
  const { error } = await query;
  if (error) throw new Error(`Job claim delete failed: ${error.message}`);
}

module.exports = { KIND, claim, takeOver, claimed, giveUp, idFrom, weekId, read, keep, change, weeksSince };
