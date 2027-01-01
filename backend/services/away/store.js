'use strict';

/**
 * What a person did on "Home while you're away" (docs/product/autopilot-v2/16-home-while-away-contract.md, section 9): one
 * AgentRequest row of kind `away` (origin `nudge`) for each trip. Its id is made from the travel dates' own id. It holds no dates, no
 * place and no name: what may wait is kept as a fingerprint of the row's id.
 *
 *   outcome: { hidden: [fingerprints], paused: [rule ids], done, over_at? }
 *
 * `done`: "Leave them off", or nothing is left to turn on. `over_at`: when it was seen that the dates had been canceled.
 * Deleted 30 days after they are back, or three days after a cancellation was seen (`tidy` in index.js), and with the account.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { idFrom } = require('../week/store');

const KIND = 'away';
const FIELDS = 'id, user_id, subject, outcome, created_at, updated_at';
const MOST_HIDDEN = 100;

const recordId = (userId, holdId) => idFrom(KIND, userId, holdId);
const fingerprint = (id, rowId) => idFrom('away_row', id, rowId);
const blank = () => ({ hidden: [], paused: [], done: false });

const read = async (query) => {
  const { data, error } = await query;
  if (error) throw new Error(`Away record failed: ${error.message}`);
  return data || [];
};
const rows = () => supabaseAdmin.from('AgentRequest').select(FIELDS).eq('kind', KIND);

const byId = async (userId, id) => (await read(rows().eq('id', id).eq('user_id', userId).limit(1)))[0] || null;
/** Every trip of this person of which something is kept. */
const listFor = (userId) => read(rows().eq('user_id', userId).order('created_at', { ascending: false }).limit(20));

/** Changes what is kept of a trip from what it is now; the first change makes the row. `change(outcome)` answers the new one, or null. */
async function change(userId, holdId, change_) {
  const id = recordId(userId, holdId);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const now = await byId(userId, id);
    const outcome = change_({ ...blank(), ...structuredClone(now?.outcome || {}) });
    if (!outcome) return now;
    const at = new Date().toISOString();
    if (now) {
      const [saved] = await read(supabaseAdmin.from('AgentRequest').update({ outcome, updated_at: at }).eq('id', id).eq('user_id', userId).eq('updated_at', now.updated_at).select(FIELDS));
      if (saved) return saved;
    } else {
      const { data, error } = await supabaseAdmin.from('AgentRequest').insert({
        id, user_id: userId, origin: 'nudge', kind: KIND, status: 'done', subject: { type: 'travel_dates', id: holdId }, outcome, created_at: at, updated_at: at, closed_at: at,
      }).select(FIELDS).single();
      if (!error) return data;
      if (error.code !== '23505') throw new Error(`Away record save failed: ${error.message}`);
    }
  }
  throw new Error('The record of a trip kept changing while it was saved');
}

/** A thing that is on again, or was paused for a later trip, belongs to no earlier one: nothing asks about it for those any more. */
async function forget(userId, ruleId, { exceptHold = null } = {}) {
  for (const record of await listFor(userId)) {
    if (record.subject?.id === exceptHold || !record.outcome.paused?.includes(ruleId)) continue;
    // eslint-disable-next-line no-await-in-loop -- one or two at most
    await change(userId, record.subject.id, (outcome) => ({ ...outcome, paused: outcome.paused.filter((one) => one !== ruleId) }));
  }
}

module.exports = { KIND, MOST_HIDDEN, recordId, fingerprint, read, rows, byId, listFor, change, forget };
