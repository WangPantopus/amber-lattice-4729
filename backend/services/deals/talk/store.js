'use strict';

/**
 * The rows behind a negotiation (supabase/migrations/20261226135414_deal_negotiation.sql). Every write is one of the database's
 * functions: each reads everything again under its locks, and refuses with a code that becomes the answer an app shows.
 */

const crypto = require('node:crypto');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const { isUuid } = require('../../ai/assistantKit');
const { DealError } = require('../switches');

const THREAD = 'id, subject_kind, subject_id, opener_id, responder_id, owner_side, state, ended_reason, revision, turns_used, agreed_revision, expires_at, manual_opener_at, manual_responder_at, looked_opener, looked_responder, told_revision, told_end, created_at, updated_at';
// Which instruction sent a step is its owner's to know: read only by `runsOf`, for that owner.
const STEP = 'id, thread_id, revision, intent, turn, side, origin, terms, terms_digest, facts_version, expires_at, created_at';

const roleOf = (thread, side) => (thread.owner_side === side ? 'poster' : 'helper');
const sideOf = (thread, role) => (role === 'poster' ? thread.owner_side : thread.owner_side === 'opener' ? 'responder' : 'opener');
const personOn = (thread, role) => (sideOf(thread, role) === 'opener' ? thread.opener_id : thread.responder_id);
const manualAt = (thread, role) => (sideOf(thread, role) === 'opener' ? thread.manual_opener_at : thread.manual_responder_at);
const lookedAt = (thread, role) => (sideOf(thread, role) === 'opener' ? thread.looked_opener : thread.looked_responder);
const withRole = (thread, step) => ({ ...step, side: roleOf(thread, step.side) });

async function rows(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what} read failed: ${error.message}`);
  return data || [];
}

async function find(id) {
  if (!isUuid(id)) return null;
  return (await rows(supabaseAdmin.from('DealThread').select(THREAD).eq('id', id).eq('subject_kind', 'gig'), 'Negotiation'))[0] || null;
}
const ofGig = (gigId) => rows(supabaseAdmin.from('DealThread').select(THREAD).eq('subject_kind', 'gig').eq('subject_id', gigId).order('created_at', { ascending: true }).limit(200), 'Negotiations');
const ofPair = async (gigId, helperId) => (await rows(supabaseAdmin.from('DealThread').select(THREAD).eq('subject_kind', 'gig').eq('subject_id', gigId)
  .or(`opener_id.eq.${helperId},responder_id.eq.${helperId}`).limit(5), 'Negotiation')).find((thread) => personOn(thread, 'helper') === helperId) || null;

/** The steps of these threads, oldest first, each with whose it is as a role: Map(thread id → steps). */
async function stepsOf(threads) {
  const out = new Map(threads.map((thread) => [thread.id, []]));
  if (!threads.length) return out;
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  for (let at = 0; at < threads.length; at += 50) {
    const ids = threads.slice(at, at + 50).map((thread) => thread.id);
    // At most four offers, two questions with their answers, a yes and a pass for each.
    for (const step of await rows(supabaseAdmin.from('DealProposal').select(STEP).in('thread_id', ids).order('revision', { ascending: true }).limit(1000), 'Offers')) {
      out.get(step.thread_id).push(withRole(byId.get(step.thread_id), step));
    }
  }
  return out;
}

const REFUSED = {
  NOT_FOUND: [404, 'TALK_NOT_FOUND', 'This isn’t here any more.'],
  NOT_SUPPORTED: [400, 'TERMS_INVALID', 'That can’t be sent here.'],
  CLOSED: [409, 'TASK_CLOSED', 'This task isn’t open any more.'],
  STARTED: [409, 'TASK_STARTED', 'This task’s time has come, so it only takes bids now.'],
  TIME_PASSED: [400, 'TIME_INVALID', 'That time has passed. Choose another one.'],
  BOOKING_BEGUN: [409, 'BOOKING_BEGUN', 'A booking of this bid has begun. It has to be finished or let go first.'],
  NO_COUNTER: [409, 'NO_COUNTER', 'This task has a set price, so there’s nothing to discuss.'],
  BLOCKED: [409, 'TALK_OVER', 'This discussion has ended.'],
  FACTS_CHANGED: [409, 'SCOPE_CHANGED', 'The task changed. Check what it includes now.'],
  TAKEN: [409, 'ALREADY_TAKEN', 'Already taken. This one is settled with someone else.'],
  HOURS_TAKEN: [409, 'HOURS_TAKEN', 'That time isn’t free any more. Suggest another one.'],
  COUNTER_WAITING: [409, 'COUNTER_WAITING', 'A change is already waiting on this bid. Answer it or take it back first.'],
  STALE: [409, 'TALK_CHANGED', 'There’s a newer offer. Look at it first.'],
  EXISTS: [409, 'TALK_EXISTS', 'You’re already discussing this one.'],
  OVER: [409, 'TALK_OVER', 'This discussion has ended.'],
  AGREED: [409, 'TALK_AGREED', 'You both like the last terms already.'],
  EXPIRED: [409, 'OFFER_EXPIRED', 'This offer’s time is up.'],
  STOPPED: [409, 'STOPPED', 'This was stopped.'],
  NO_BID: [409, 'BID_CHANGED', 'This bid isn’t there any more.'],
  BID_CHANGED: [409, 'BID_CHANGED', 'This bid changed. Look at it again.'],
  BID_STANDS: [409, 'BID_STANDS', 'You have a bid on this task. You can change it there.'],
  NOT_YOUR_TURN: [409, 'NOT_YOUR_TURN', 'It’s their turn to answer.'],
  ANSWER_FIRST: [409, 'ANSWER_FIRST', 'Answer the question first, or pass.'],
  NOTHING_TO_ANSWER: [409, 'NOTHING_TO_ANSWER', 'There’s no question waiting.'],
  ASKED_ALREADY: [409, 'ASKED_ALREADY', 'You’ve asked once already. Send an offer, say yes or pass.'],
  NO_TURNS: [409, 'NO_TURNS', 'Each side has made its two offers. Say yes or pass.'],
  REPEAT: [422, 'SAME_OFFER', 'That’s the same as an earlier offer. Change something first.'],
  UNSAID: [422, 'UNSAID', 'They haven’t said what’s included yet. Ask first.'],
  REQUEST_REUSED: [422, 'REQUEST_REUSED', 'This was already sent with something else in it. Open the discussion again.'],
};
/** The refusal as an app shows it. `kind` stays on the error for the job, which needs to know what happened. */
function refusal(kind, more = {}) {
  const [status, code, message] = REFUSED[kind] || [503, 'TALK_UNAVAILABLE', 'We couldn’t check this right now. Please try again.'];
  return Object.assign(new DealError(status, code, message, more), { kind });
}

async function call(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  // Busy (a lock that didn't come, two at once): nothing was written, and the same request can be sent again.
  if (error && /^(40|55P03|57014)/.test(error.code || '')) throw refusal('BUSY');
  if (error) throw new Error(`${name} failed: ${error.message}`);
  if (data?.error) throw refusal(data.error, data.thread ? { talk_id: data.thread.id } : {});
  return data;
}

const propose = ({ gigId, sender, counterparty, revision, requestId, intent, terms, digest, factsVersion, expiresAt, rule = null, opening = null }) => call('propose_deal', {
  p_subject_kind: 'gig', p_subject_id: gigId, p_sender: sender, p_counterparty: counterparty, p_expected_revision: revision, p_request_id: requestId, p_intent: intent, p_terms: terms, p_digest: digest,
  p_facts_version: factsVersion, p_expires_at: expiresAt, p_rule_id: rule?.id || null, p_rule_revision: rule?.revision || null, p_opening: opening,
});
const answer = ({ threadId, sender, revision, requestId, say, factsVersion, rule = null }) => call('answer_deal', {
  p_thread_id: threadId, p_expected_revision: revision, p_sender: sender, p_request_id: requestId, p_answer: say, p_facts_version: factsVersion, p_rule_id: rule?.id || null, p_rule_revision: rule?.revision || null,
});
const takeOver = (threadId, personId) => call('take_over_deal', { p_thread_id: threadId, p_person: personId });
const expire = () => call('expire_deals', {});

/** This side's instruction has looked at this step: it isn't worked out again. Not a step, so nothing else changes. */
async function looked(thread, role, revision) {
  const { error } = await supabaseAdmin.from('DealThread').update({ [`looked_${sideOf(thread, role)}`]: revision }).eq('id', thread.id);
  if (error) throw new Error(`Negotiation not marked: ${error.message}`);
}

/** Who was told of what stays with the negotiation, so that a notice someone deleted doesn't come back. */
async function told(threadId, fields) {
  const { error } = await supabaseAdmin.from('DealThread').update(fields).eq('id', threadId);
  if (error) throw new Error(`Negotiation not marked: ${error.message}`);
}

/** The steps one instruction sent: [{ thread_id, revision, intent, created_at }], newest first. Its owner's alone. */
const sentBy = (ruleId, sinceMs = 0) => rows(supabaseAdmin.from('DealProposal').select('thread_id, revision, intent, turn, created_at').eq('rule_id', ruleId)
  .gte('created_at', new Date(sinceMs).toISOString()).order('created_at', { ascending: false }).limit(500), 'Sent offers');

/** An id that is the same for the same thing done once, however often a job tries it. */
function onceId(...parts) {
  const hex = crypto.createHash('sha256').update(parts.join('|')).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

module.exports = { THREAD, roleOf, sideOf, personOn, manualAt, lookedAt, find, ofGig, ofPair, stepsOf, refusal, propose, answer, takeOver, expire, looked, told, sentBy, onceId };
