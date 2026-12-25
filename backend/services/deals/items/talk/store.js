'use strict';

/**
 * The rows behind a negotiation about an item (supabase/migrations/20261226201500_item_negotiation.sql): the same threads and steps as about a
 * task, with a buyer and a seller. Every write is one of the database's functions, which reads everything again under its locks.
 */

const supabaseAdmin = require('../../../../config/supabaseAdmin');
const { isUuid } = require('../../../ai/assistantKit');
const { DealError } = require('../../switches');
const base = require('../../talk/store');

// The seller owns the item, as a poster owns a task; the buyer sends the offer, as a helper sends the bid.
const FROM = { poster: 'seller', helper: 'buyer' };
const TO = { seller: 'poster', buyer: 'helper' };
const other = (role) => (role === 'seller' ? 'buyer' : 'seller');
const personOn = (thread, role) => base.personOn(thread, TO[role]);
const manualAt = (thread, role) => base.manualAt(thread, TO[role]);
const lookedAt = (thread, role) => base.lookedAt(thread, TO[role]);
const looked = (thread, role, revision) => base.looked(thread, TO[role], revision);

async function rows(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what} read failed: ${error.message}`);
  return data || [];
}
const threads = () => supabaseAdmin.from('DealThread').select(base.THREAD).eq('subject_kind', 'listing');
const find = async (id) => (isUuid(id) ? (await rows(threads().eq('id', id), 'Negotiation'))[0] || null : null);
const ofListing = (listingId) => rows(threads().eq('subject_id', listingId).order('created_at', { ascending: true }).limit(200), 'Negotiations');
const ofPair = async (listingId, buyerId) => (await rows(threads().eq('subject_id', listingId).or(`opener_id.eq.${buyerId},responder_id.eq.${buyerId}`).limit(5), 'Negotiation')).find((thread) => personOn(thread, 'buyer') === buyerId) || null;
/** The steps of these threads, oldest first, each with whose it is: Map(thread id → steps). */
async function stepsOf(list) {
  const found = await base.stepsOf(list);
  return new Map([...found].map(([id, steps]) => [id, steps.map((step) => ({ ...step, side: FROM[step.side] }))]));
}

const REFUSED = {
  CLOSED: [409, 'LISTING_UNAVAILABLE', 'This one isn’t for sale any more.'],
  NO_COUNTER: [409, 'NO_COUNTER', 'There’s no price to discuss here.'],
  FACTS_CHANGED: [409, 'LISTING_CHANGED', 'The listing changed. Look at it before you go on.'],
  TAKEN: [409, 'ALREADY_TAKEN', 'Already taken. This one is settled with someone else.'],
  GOAL_TAKEN: [409, 'NOT_NOW', 'This can’t be settled right now.'],
  BOOKING_BEGUN: [409, 'SALE_BEGUN', 'You’ve agreed on this one already. It’s paid or called off as a sale.'],
  COUNTER_WAITING: [409, 'COUNTER_WAITING', 'A counter-offer is already waiting. It has to be answered first.'],
  NO_BID: [409, 'OFFER_CHANGED', 'This offer isn’t there any more.'], BID_CHANGED: [409, 'OFFER_CHANGED', 'This offer changed. Look at it again.'],
  BID_STANDS: [409, 'OFFER_STANDS', 'You’ve made an offer on this one. Take it back first to suggest something else.'],
  UNSAID: [422, 'UNSAID', 'These terms don’t say when. Suggest a time first.'],
};
/** The refusal as an app shows it, in an item's words where they differ. `kind` stays on the error for the job. */
function refusal(kind, more = {}) {
  if (!REFUSED[kind]) return base.refusal(kind, more);
  const [status, code, message] = REFUSED[kind];
  return Object.assign(new DealError(status, code, message, more), { kind });
}
async function call(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error && /^(40|55P03|57014)/.test(error.code || '')) throw refusal('BUSY');
  if (error) throw new Error(`${name} failed: ${error.message}`);
  if (data?.error) throw refusal(data.error, data.thread ? { talk_id: data.thread.id } : {});
  return data;
}
const propose = ({ listing, sender, counterparty, revision, requestId, terms, digest, expiresAt, rule = null, opening = null }) => call('propose_item_deal', {
  p_listing_id: listing.id, p_sender: sender, p_counterparty: counterparty, p_expected_revision: revision, p_request_id: requestId, p_terms: terms, p_digest: digest, p_facts_version: listing.facts_version,
  p_expires_at: expiresAt, p_rule_id: rule?.id || null, p_rule_revision: rule?.revision || null, p_opening: opening,
});
const answer = ({ listing, threadId, sender, revision, requestId, say, rule = null }) => call('answer_item_deal', {
  p_thread_id: threadId, p_expected_revision: revision, p_sender: sender, p_request_id: requestId, p_answer: say, p_facts_version: listing.facts_version, p_rule_id: rule?.id || null, p_rule_revision: rule?.revision || null,
});
const settle = () => call('settle_item_deals', { p_limit: 500 });

module.exports = { THREAD: base.THREAD, other, personOn, manualAt, lookedAt, looked, find, ofListing, ofPair, stepsOf, refusal, propose, answer, settle, takeOver: base.takeOver, told: base.told, sentBy: base.sentBy, onceId: base.onceId };
