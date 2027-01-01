'use strict';

/**
 * Record the business contact after completion, including retries from a status
 * read or settlement. None of those calls represents a request to share a job
 * with the household. Leave existing Home entries intact and the receipt private.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { fail, notFound, unavailable, isUuid } = require('./errors');
const homes = require('./homes');
const { tradeOf } = require('./trades');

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

function serviceForHome(job) {
  if (!job.home_id || job.home_log_id || job.dispatch_kind !== 'service' || job.route_mode === 'crew_day'
    || job.crew_day_group_id || !['confirmed', 'recorded'].includes(job.status)
    || !['user', 'household'].includes(job.origin_type) || !job.confirmed_at || !job.accepted_fulfiller_id) return null;
  const trade = tradeOf(job.scope_packet?.category);
  return trade?.log ? trade : null;
}

// Separate from completion, settlement and AI tools. The Home and the service
// come from the job. A client can confirm only what the server just showed.
async function homeRecord({ user, dispatchId, review = null }) {
  if (!isUuid(dispatchId) || !user?.id) throw notFound();
  const { data: job, error } = await supabaseAdmin.from('Dispatch')
    .select('home_id, scope_packet, status, dispatch_kind, route_mode, crew_day_group_id, origin_type, confirmed_at, accepted_fulfiller_id')
    .eq('id', dispatchId).eq('origin_user_id', user.id).maybeSingle();
  if (error) throw unavailable();
  if (!job) throw notFound();
  const trade = serviceForHome(job);
  if (!trade) {
    throw fail(409, 'HOME_RECORD_UNAVAILABLE', 'This receipt can’t be saved to a Home.');
  }
  const denied = () => fail(403, 'HOME_RECORD_DENIED', 'You need permission to view and edit this Home’s maintenance history.');
  const access = await homes.disclosure(job.home_id, user.id, true);
  if (!access?.record) throw denied();
  const { data, error: saveError } = await supabaseAdmin.rpc('dispatch_home_record', {
    p_dispatch_id: dispatchId, p_actor_id: user.id, p_home_id: job.home_id,
    p_trade: trade.key, p_title: trade.label, p_category: trade.log, p_review: review,
  });
  if (saveError || !data) throw unavailable();
  if (data.result === 'denied') throw denied();
  if (data.result === 'changed') {
    throw fail(409, 'HOME_REVIEW_CHANGED', 'The Home or who can see this entry changed. Review it again before saving.');
  }
  if (data.result === 'saved') return { saved: true };
  if (review !== null || data.result !== 'preview' || !Number.isSafeInteger(data.other_readers) || data.other_readers < 0) {
    throw unavailable();
  }
  return { saved: false, review: data.review, service: data.service, confirmed_at: data.confirmed_at,
    other_readers: data.other_readers, home_id: job.home_id };
}

module.exports = { writeBack, homeRecord, serviceForHome };
