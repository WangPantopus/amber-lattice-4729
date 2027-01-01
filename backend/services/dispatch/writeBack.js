'use strict';

/**
 * Record the business contact after completion, including retries from a status
 * read or settlement. None of those calls represents a request to share a job
 * with the household. Leave existing Home entries intact and the receipt private.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');

async function checked(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

/**
 * The customer record (BRIEF ruling 4): a job answered with a Wave C quote was recorded by Wave C's accept and its
 * final bill (`quote_rail`), never again. A business paid on the `dispatch` rail (a Crew Day, 2B) is recorded here, once
 * confirmed, as a business chosen for a job through Pantopus (the record's existing `task` feature, way in `dispatch`),
 * which recounts what the person paid from the captured payments: safe to repeat, never a second count. A person helper
 * is not a business: nothing is recorded.
 * @returns {Promise<'quote_rail'|'recorded'|'none'>}
 */
async function customerRecord(dispatch) {
  if (dispatch.linked_quote_id) return 'quote_rail';
  if (dispatch.accepted_fulfiller_type !== 'business' || !dispatch.accepted_fulfiller_id) return 'none';
  const row = await require('../businessCustomers').recordBusinessContact({
    businessUserId: dispatch.accepted_fulfiller_id, userId: dispatch.origin_user_id, feature: 'task', wayIn: 'dispatch',
    basis: 'pantopus', at: dispatch.confirmed_at || null,
  });
  return row ? 'recorded' : 'none';
}

/**
 * @param {{ dispatch: object, actorId: string }} input
 * @returns {Promise<{ home_log_id: string|null, skipped: string|null, customer: 'quote_rail'|'recorded'|'none', photos: number }>}
 */
async function writeBack({ dispatch: given, actorId }) {
  const dispatchId = given?.id;
  const answer = (fields) => ({ home_log_id: null, skipped: null, customer: 'none', photos: 0, ...fields });
  if (!dispatchId) return answer({ skipped: 'not_confirmed' });
  // Read again: the caller's copy may be from before a concurrent confirm finished.
  const dispatch = await checked(supabaseAdmin.from('Dispatch')
    .select('origin_user_id, status, linked_quote_id, accepted_fulfiller_type, accepted_fulfiller_id, confirmed_at')
    .eq('id', dispatchId).maybeSingle(), 'Dispatch read failed');
  if (!dispatch) return answer({ skipped: 'not_confirmed' });
  if (String(dispatch.origin_user_id).toLowerCase() !== String(actorId || '').toLowerCase()) return answer({ skipped: 'not_requester', customer: dispatch.linked_quote_id ? 'quote_rail' : 'none' });
  if (!['confirmed', 'recorded'].includes(dispatch.status)) return answer({ skipped: 'not_confirmed', customer: dispatch.linked_quote_id ? 'quote_rail' : 'none' });
  const customer = await customerRecord(dispatch);
  return answer({ skipped: 'private_receipt', customer });
}

module.exports = { writeBack };
