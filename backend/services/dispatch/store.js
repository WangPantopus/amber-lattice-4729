'use strict';

/**
 * The rows of Real-World Dispatch (Stage 2): reading "Dispatch" and "DispatchInvite", and the one way a status moves.
 *
 * Nothing here or anywhere in the server writes `Dispatch.status`: every move is the database's `transition_dispatch`
 * (or one of the two functions that make their own single move, `approve_dispatch_quote` and
 * `claim_first_accept_invite`), which hold the row's lock, the table of legal moves and the access wipe. `transition`
 * turns the function's answer into the row or the refusal.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { fail, notFound, unavailable, invalidState, isUuid } = require('./errors');

const ACTIVE = ['routing', 'offers_ready', 'scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];
const CLOSED = ['confirmed', 'recorded', 'unfilled', 'cancelled', 'refunded'];
const OPEN_FOR_QUOTES = ['routing', 'offers_ready'];
const WORKING = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];

async function readDispatch(dispatchId) {
  if (!isUuid(dispatchId)) return null;
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('id', dispatchId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

async function readInvite(inviteId) {
  if (!isUuid(inviteId)) return null;
  const { data, error } = await supabaseAdmin.from('DispatchInvite').select('*').eq('id', inviteId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/** Every invite of these dispatches, oldest first (a stable order: who was asked, as they were asked). */
async function invitesOf(dispatchIds) {
  const ids = (dispatchIds || []).filter(isUuid);
  if (!ids.length) return [];
  const { data, error } = await supabaseAdmin.from('DispatchInvite').select('*').in('dispatch_id', ids)
    .order('sent_at', { ascending: true }).order('id', { ascending: true });
  if (error) throw unavailable();
  return data || [];
}

/** This candidate's invite on this dispatch, or null. */
async function inviteFor(dispatchId, candidateId) {
  if (!isUuid(dispatchId) || !isUuid(candidateId)) return null;
  const { data, error } = await supabaseAdmin.from('DispatchInvite').select('*').eq('dispatch_id', dispatchId).eq('candidate_id', candidateId)
    .order('sent_at', { ascending: false }).limit(1);
  if (error) throw unavailable();
  return data?.[0] || null;
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const encodeCursor = (row, column) => Buffer.from(`${row[column]}|${row.id}`).toString('base64url');
function decodeCursor(value) {
  if (!value) return null;
  const parts = Buffer.from(String(value), 'base64url').toString('utf8').split('|');
  const [at, id] = parts;
  // As the database writes a time: it goes into the query's text. A real time, too: the shape alone lets through a
  // thirteenth month, which the database refuses (an error where a "start again" belongs).
  if (parts.length !== 2 || !TIMESTAMP.test(at || '') || !Number.isFinite(Date.parse(at)) || !isUuid(id)) {
    throw fail(400, 'VALIDATION', 'Start this list again.', { field: 'cursor' });
  }
  return { at, id };
}
const pageSize = (limit) => Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

/** A page of rows newest first by `column`, with the cursor for the next. `filter(query)` narrows it. */
async function page(table, column, filter, { cursor = null, limit = 20 } = {}) {
  const size = pageSize(limit);
  const after = decodeCursor(cursor);
  let query = filter(supabaseAdmin.from(table).select('*')).order(column, { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  if (after) query = query.or(`${column}.lt."${after.at}",and(${column}.eq."${after.at}",id.lt.${after.id})`);
  const { data, error } = await query;
  if (error) throw unavailable();
  const rows = (data || []).slice(0, size);
  return { rows, next_cursor: (data || []).length > size ? encodeCursor(rows[rows.length - 1], column) : null };
}

/**
 * Moves a dispatch through the database's `transition_dispatch`. `from` is what the caller believes the status is.
 * `patch` carries the function's control keys (`actor`, `actor_id`, `invites`, `invite`, `expected_terms_digest`) and
 * the columns that change with the move.
 *
 * @returns {Promise<object>} the function's whole answer ({ ok: true, replayed, from, dispatch, ... })
 * @throws the refusal: INVALID_STATE (with the dispatch to answer) for a move that isn't open, TERMS_CHANGED, or the
 *   function's own code where a caller maps it (err.refusal is its answer).
 */
async function transition(dispatchId, from, to, patch) {
  const { data, error } = await supabaseAdmin.rpc('transition_dispatch', {
    p_dispatch_id: dispatchId, p_from_statuses: Array.isArray(from) ? from : [from], p_to_status: to, p_patch: patch,
  });
  if (error) {
    logger.error('dispatch.transition_failed', { dispatchId, to, error: error.message, code: error.code });
    throw unavailable();
  }
  if (data?.ok) return data;
  throw refusalOf(data, dispatchId);
}

/** Why a requester calls their own request off, by choice (the words tasks use). Kept for them, and never told to who was asked. */
const CANCEL_REASONS = ['changed_plans', 'found_someone_else', 'too_expensive', 'other'];

/** `transition` to `cancelled`, with the requester's reason when they gave one: both are written, or neither. */
async function cancelAs(dispatchId, from, patch, reason = null) {
  if (!reason) return transition(dispatchId, from, 'cancelled', patch);
  const { data, error } = await supabaseAdmin.rpc('cancel_dispatch_with_reason', {
    p_dispatch_id: dispatchId, p_from_statuses: from, p_patch: patch, p_reason: reason,
  });
  if (error) {
    logger.error('dispatch.transition_failed', { dispatchId, to: 'cancelled', error: error.message, code: error.code });
    throw unavailable();
  }
  if (data?.ok) return data;
  throw refusalOf(data, dispatchId);
}

// What a run of the clock looks at, page by page, so that rows which can't be helped never hide the ones behind them. The most
// is far above real use.
const EVERY_PAGE = 200;
const EVERY_MOST = 5000;
/** Every row a query finds. `build` makes the query anew for each page; it must select `id`. */
async function everyRow(build) {
  const out = [];
  while (out.length < EVERY_MOST) {
    let query = build().order('id', { ascending: true }).limit(EVERY_PAGE);
    if (out.length) query = query.gt('id', out[out.length - 1].id);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if ((data || []).length < EVERY_PAGE) break;
  }
  return out;
}

/** `fn` for each of `list`, at most `limit` of them at once; the answers in the list's own order. */
async function inTurns(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const index = next;
      next += 1;
      out[index] = await fn(list[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), list.length) }, worker));
  return out;
}

/** The refusal of one of the three functions, as an error the routes can answer. */
function refusalOf(answer, dispatchId) {
  const code = answer?.error || 'UNKNOWN';
  const extra = { refusal: answer, dispatchId };
  switch (code) {
    case 'DISPATCH_NOT_FOUND':
    case 'INVITE_NOT_FOUND':
    case 'CANDIDATE_NOT_FOUND':
      return Object.assign(notFound(), { refusal: answer });
    case 'STATUS_MISMATCH':
    case 'ILLEGAL_TRANSITION':
    case 'NOT_APPROVABLE':
    case 'NOT_APPROVED':
    case 'ALREADY_CONFIRMED':
    case 'NOT_CONFIRMED':
    case 'QUOTED_INVITES_REMAIN':
    case 'NOT_ROUTING':
    case 'QUOTE_ACCEPTED':
    // An approval can't be undone while its quote is still open in Wave C (it is closed there first, then asked again).
    case 'QUOTE_STILL_OPEN':
      return Object.assign(invalidState(dispatchId), extra);
    case 'ACTOR_NOT_ALLOWED':
      return Object.assign(notFound(), { refusal: answer });
    case 'TERMS_CHANGED':
      return fail(409, 'TERMS_CHANGED', 'The terms changed since you looked. Check them and approve again.', extra);
    case 'ALREADY_APPROVED':
      return fail(409, 'ALREADY_APPROVED', 'You already chose a quote for this request.', extra);
    case 'INVITE_NOT_OPEN':
    case 'INVITE_EXPIRED':
    case 'ROUTING_EXPIRED':
    case 'ALREADY_CLAIMED':
    // Paid help with no card hold standing behind it can't be taken.
    case 'PAYMENT_REQUIRED':
    // A request that is taken, not quoted (a favor, paid help), or the reverse.
    case 'WRONG_ROUTE_MODE':
      return fail(409, 'INVITE_CLOSED', 'This request is no longer open.', extra);
    case 'QUOTE_NOT_OPEN':
      return fail(409, 'TERMS_CHANGED', "That quote isn't open any more. Check what is.", extra);
    case 'QUOTE_NOT_LINKABLE':
    case 'QUOTE_MISMATCH':
      return Object.assign(notFound(), { refusal: answer });
    case 'LICENSE_REQUIRED':
      return fail(422, 'LICENSE_REQUIRED', 'This job needs a business with an active license.', extra);
    case 'BLOCKED':
    case 'CANDIDATE_TYPE_NOT_ALLOWED':
    case 'NO_OPEN_INVITES':
    case 'TOO_MANY_INVITES':
      return fail(422, 'CANDIDATE_NOT_ELIGIBLE', "One of those businesses can't be asked. Choose again.", extra);
    default:
      logger.error('dispatch.unexpected_refusal', { dispatchId, code });
      return Object.assign(unavailable(), extra);
  }
}

module.exports = {
  ACTIVE, CLOSED, OPEN_FOR_QUOTES, WORKING, CANCEL_REASONS,
  readDispatch, readInvite, invitesOf, inviteFor, page, everyRow, transition, cancelAs, refusalOf, inTurns,
};
