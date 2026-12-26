'use strict';

/**
 * The late fee of a task that somebody cancels for a private reason (docs/product/deal-agent/09-commitment-contract.md, section 11.2), behind a switch of its
 * own that is off. What the fee is, and whether it is waived, the database decides (gig_stop_terms, begin_gig_stop); here are the words, and what a person
 * at Pantopus decides about a fee they were asked to look at. Until they have, nothing is charged: the hold stays, and it goes when nobody looked in time.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { isFeatureEnabled, isFeatureEnabledOrThrow } = require('./featureFlagService');
const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
const { DealError } = require('./deals/switches');
const words = require('./deals/words');

const SWITCH = 'deal_fee_waiver';
const isOn = (user) => isFeatureEnabled(SWITCH, user);
const PRIVATE = ['emergency', 'safety_concern'];
/** Before something is charged: a switch that can't be read is not "off" for somebody whose reason would waive the fee. Throws then, and the app tries again. */
const isOnFor = (user, reason) => (PRIVATE.includes(reason) ? isFeatureEnabledOrThrow(SWITCH, user) : isOn(user));
const PAGE = 200;
// The server is there before its step for a moment while a release goes out: nothing can have been asked by then.
const NOT_THERE = '42703';

const firstOf = async (userId, otherwise) => (await loadTaskPersonName(userId, otherwise)).split(/\s+/)[0];
const zoneFor = (userId) => require('./ai/chatContext').userTimeZone(userId);
const when = (at, zone) => words.near(words.at(at, zone), words.at(Date.now(), zone));

// ─── Before the tap ────────────────────────────────────────────────────────

/** What somebody reads before they ask for a look, and what is kept with their request: that the fee can still come. */
const askLine = (late, zone) => `The task is canceled right away. Somebody looks at it by ${when(late.askUntil, zone)} and decides whether the ${words.dollars(late.cents)} fee stays. If it does, it’s charged then. If nobody has by then, there’s no fee.`;

/** What each private reason means for the fee, beside its label: { waived, line, ask } or null. `late`: read_gig_stop_preview's `lateFee`. */
async function besideReasons(choices, late, { actorId, terms }) {
  if (!late?.cents) return choices.map((one) => ({ ...one, fee: null }));
  const fee = words.dollars(late.cents);
  const zone = await zoneFor(actorId);
  // Only a poster has a late fee, or somebody who acts for one: the other side is the helper.
  const other = await firstOf(terms.workerId, 'The helper').catch(() => 'The helper');
  const quiet = `${other} reads that it was canceled and that no fee comes, not why.`;
  const said = {
    safety_concern: { waived: true, line: `The ${fee} late fee is waived. ${quiet}`, ask: null },
    emergency: !late.emergencyWaivedAt ? { waived: true, line: `The ${fee} late fee is waived this time. That happens by itself once in 12 months. ${quiet}`, ask: null } : {
      waived: false, line: `The ${fee} late fee stays. It was waived for you on ${words.at(late.emergencyWaivedAt, zone).toFormat('LLLL d')}, and that happens by itself once in 12 months.`,
      ask: late.askUntil ? { label: 'Ask us to look at it', line: askLine(late, zone) } : null,
    },
  };
  return choices.map((one) => ({ ...one, fee: said[one.key] || null }));
}

// ─── What came of it, for whoever asked ────────────────────────────────────

const isAsked = (request) => Boolean(request?.late_fee?.asked_at);
/** `fee_review` in the answer of a stop, for the person who made it alone: null when nobody was asked. */
async function reviewOf(request) {
  if (!isAsked(request)) return null;
  const { cents, due_at: due, outcome, decided } = request.late_fee;
  const fee = words.dollars(cents);
  if (outcome) return { state: outcome === 'charged' ? 'charged' : 'waived', due_at: null, line: outcome === 'charged' ? `The ${fee} fee was charged.` : 'There’s no fee.' };
  // Decided, and Stripe hasn't answered yet.
  if (decided) return { state: 'open', due_at: null, line: decided === 'stand' ? `We looked at it, and the ${fee} fee stands. It’s being charged now.` : 'There’s no fee. The hold on your card is being released.' };
  return { state: 'open', due_at: due, line: `We’re looking at the ${fee} fee. Nothing is charged before that, and there’s an answer by ${when(due, await zoneFor(request.actor_id))}.` };
}

// ─── The person who looks ──────────────────────────────────────────────────

async function rpc(name, args) {
  const { data, error } = await supabaseAdmin.rpc(name, args);
  if (error) throw Object.assign(new Error(`${name}: ${error.message}`), { code: error.code });
  return data;
}
/** The sentence as it reads right now, for the request that is about to be made; null when there is nothing to ask about (then the request is refused). */
async function toldFor({ gigId, actorId, reason }) {
  const { lateFee: late } = await rpc('read_gig_stop_preview', { p_gig_id: gigId, p_actor_id: actorId, p_action: 'cancel', p_reason: reason });
  return late?.askUntil ? askLine(late, await zoneFor(actorId)) : null;
}
const ROWS = 'id, gig_id, payment_id, actor_id, action, reason, state, terms, receipt, late_fee, created_at, gig:gig_id(id, title)';
const DID = { waive: 'Waived it', stand: 'Let it stand', lapse: 'Nobody looked in time, so there is no fee' };

/** The open ones, the earliest deadline first; or one, also when it is settled. For admins alone. */
async function list({ id = null } = {}) {
  let query = supabaseAdmin.from('GigStopRequest').select(ROWS).not('late_fee->asked_at', 'is', null);
  query = id ? query.eq('id', id) : query.is('late_fee->settled_at', null);
  const { data: rows, error } = await query.order('created_at').limit(PAGE);
  if (error) throw new Error(`Late fees read failed: ${error.message}`);
  const actors = [...new Set(rows.map((row) => row.actor_id).filter(Boolean))];
  const people = [...new Set(rows.flatMap((row) => [row.terms.ownerId, row.terms.workerId, row.actor_id, row.late_fee.decided_by]).filter(Boolean))];
  const [{ data: named, error: namedError }, { data: before, error: beforeError }] = await Promise.all([
    people.length ? supabaseAdmin.from('User').select('id, name, username').in('id', people) : { data: [], error: null },
    // How often a fee was waived for them already, by the rule or by a person.
    actors.length ? supabaseAdmin.from('GigStopRequest').select('id, actor_id, late_fee, created_at, gig:gig_id(title)').in('actor_id', actors).not('late_fee', 'is', null).gte('created_at', new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString()).order('created_at', { ascending: false }).limit(500) : { data: [], error: null },
  ]);
  if (namedError || beforeError) throw new Error(`Late fees read failed: ${(namedError || beforeError).message}`);
  const nameOf = new Map(named.map((one) => [one.id, one.name || one.username]));
  const person = (userId) => (userId ? { id: userId, name: nameOf.get(userId) || null } : null);
  return rows.map(({ late_fee: late, terms, ...row }) => ({
    id: row.id, gig_id: row.gig_id, payment_id: row.payment_id, title: row.gig?.title || 'A task', poster: person(terms.ownerId), helper: person(terms.workerId), canceled_by: person(row.actor_id),
    fee_cents: late.cents, fee_text: words.dollars(late.cents), total_text: words.dollars(terms.amountCents), said: require('./deals/privateReasons').forAdmin(late.why), asked_at: late.asked_at, due_at: late.due_at,
    state: late.outcome || (late.decided ? 'deciding' : 'open'), can: late.decided ? [] : Date.parse(late.due_at) > Date.now() ? ['waive', 'stand'] : ['waive'],
    waived_before: before.filter((one) => one.actor_id === row.actor_id && one.id !== row.id && (one.late_fee.waived_by || one.late_fee.outcome === 'waived')).map((one) => ({ at: one.created_at, title: one.gig?.title || 'A task', by: one.late_fee.waived_by ? 'by itself' : one.late_fee.decided === 'lapse' ? 'nobody looked in time' : 'by a person' })),
    log: late.decided ? [{ did: late.decided, text: DID[late.decided], note: late.note || null, at: late.decided_at, by: late.decided_by ? nameOf.get(late.decided_by) || 'An admin' : null }] : [],
  })).sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
}

/** Somebody asked: whoever looks at these gets an email with the page. Never in the way of the cancellation. */
function tellAdmins({ id, late_fee: late }) {
  return require('./adminAlerts').notifyTaskFee({ requestId: id, dueAt: late.due_at }).then(() => rpc('note_gig_late_fee', { p_request_id: id, p_key: 'admins_at' }))
    .catch((err) => logger.error('No admin was told of a late fee', { requestId: id, error: err.message }));
}

async function rowOf(id) {
  const { data, error } = await supabaseAdmin.from('GigStopRequest').select(ROWS).eq('id', id).maybeSingle();
  if (error) throw new Error(`Late fee read failed: ${error.message}`);
  return data;
}

/** Does what was decided: Stripe first, by a key of its own, then it is written with Stripe's proof, and then both hear it. Every step can be done again. */
async function settle(request) {
  if (request.late_fee.settled_at) { await tell(request); return request; }
  const proof = await require('./gigStopService').proofForLateFee(request);
  const done = await rpc('settle_gig_late_fee', { p_request_id: request.id, p_proof: proof });
  if (done.error) throw new Error(`Late fee not settled: ${done.error}`);
  await tell(done.request);
  require('./liveCards').followTask(request.gig_id, 'status-change');
  return done.request;
}

/** Whoever asked hears the answer; the other one only what it means for them, and only when a fee was charged after all or doesn't come. */
async function tell({ id, gig_id: gigId, actor_id: actorId, terms, late_fee: late, receipt }) {
  const { createNotification } = require('./notificationService');
  const title = (await rowOf(id))?.gig?.title || 'your task';
  const say = (userId, key, head, body) => (userId ? createNotification({ userId, type: 'gig_cancelled', title: head, body, icon: 'ℹ️', link: `/gigs/${gigId}`, metadata: { gig_id: gigId }, idempotencyKey: `gig-late-fee:${id}:${key}`, orThrow: true }) : null);
  const fee = words.dollars(late.cents);
  const charged = late.outcome === 'charged';
  const looked = late.decided === 'lapse' ? 'Nobody had looked at it in time.' : 'We looked at it.';
  await say(actorId, 'asked', charged ? `The ${fee} fee stands: ${title}` : `There’s no fee: ${title}`, charged ? `${looked} The fee is charged now, and the rest of the hold on your card goes.` : `${looked} Nothing is charged, and the hold on your card goes.`);
  if (String(terms.workerId) !== String(actorId)) await say(terms.workerId, 'other', `${title} was canceled`, charged ? `A cancellation fee of ${words.dollars(receipt.feeCents)} was charged.` : 'No cancellation fee comes.');
  await rpc('note_gig_late_fee', { p_request_id: id, p_key: 'told_at' });
}

/** Stripe says that something happened to this payment: what was decided about its fee is written now, if it wasn't yet. */
async function settleFor(paymentId) {
  const { data, error } = await supabaseAdmin.from('GigStopRequest').select('*').eq('payment_id', paymentId).not('late_fee->decided', 'is', null).is('late_fee->settled_at', null).maybeSingle();
  if (error?.code === NOT_THERE) return null;
  if (error) throw Object.assign(new Error(`Late fee read failed: ${error.message}`), { statusCode: 503 });
  return data ? settle(data) : null;
}

const REFUSED = {
  NOT_FOUND: () => new DealError(404, 'FEE_NOT_FOUND', 'This fee could not be found.'),
  LAPSED: () => new DealError(409, 'FEE_LAPSED', 'The time to decide is over, so there’s no fee. Reload the page.'),
  DECIDED: ({ what }) => new DealError(409, 'FEE_DECIDED', `This was decided already: ${String(DID[what] || 'done').toLowerCase()}. Reload the page.`),
  NOTE: () => new DealError(400, 'NOTE_NEEDED', 'Say why, in a few words.'),
  OWN: () => new DealError(403, 'OWN_CASE', 'This is about a task of your own. Somebody else has to decide it.'),
};
/** `what`: waive or stand. Answers its row as the list has it. */
async function decide({ requestId, adminId, what, note }) {
  const done = await rpc('decide_gig_late_fee', { p_request_id: requestId, p_what: what, p_admin_id: adminId, p_note: note });
  // What they were promised happens now, not when the job comes by.
  if (done.error === 'LAPSED') await lapse(requestId).catch((err) => logger.error('gig.late_fee_not_settled', { requestId, error: err.message }));
  if (done.error) throw (REFUSED[done.error] || REFUSED.NOT_FOUND)(done);
  // Stripe not answering right now changes nothing about what was decided: sweep goes on with it.
  if (!done.request.late_fee.settled_at) await settle(done.request).catch((err) => logger.error('gig.late_fee_not_settled', { requestId, error: err.message }));
  return (await list({ id: requestId }))[0];
}

/** Nobody had looked in time: there is no fee. Answers null when that isn't so. */
async function lapse(id) {
  const done = await rpc('decide_gig_late_fee', { p_request_id: id, p_what: 'lapse' });
  return done.error ? null : settle(done.request);
}

/** Every five minutes (jobs/reconcileGigStop.js): what was decided and isn't done yet, what nobody has looked at in time, and what nobody has been told. */
async function sweep(now = Date.now()) {
  const { data, error } = await supabaseAdmin.from('GigStopRequest').select('*').not('late_fee->asked_at', 'is', null).is('late_fee->told_at', null).order('created_at').limit(PAGE);
  if (error?.code === NOT_THERE) return 0;
  if (error) throw new Error(`Late fees read failed: ${error.message}`);
  let settled = 0;
  for (const row of data) {
    try {
      if (row.late_fee.decided) await settle(row);
      else if (Date.parse(row.late_fee.due_at) > now) {
        // The server that ended the task stopped before it had told them.
        if (!row.late_fee.admins_at && Date.parse(row.late_fee.asked_at) < now - 2 * 60 * 1000) await tellAdmins(row);
        continue;
      } else if (!(await lapse(row.id))) continue;
      settled += 1;
    } catch (err) {
      logger.error('gig.late_fee_not_settled', { requestId: row.id, error: err.message });
      // An hour of trying is more than Stripe being slow. Somebody waits for their money or for an answer.
      if (row.late_fee.decided && !row.late_fee.settled_at && Date.parse(row.late_fee.decided_at) < now - 60 * 60 * 1000) await require('./alertingService').sendAlert({ severity: 'critical', title: 'A late fee can’t be settled', message: 'It was decided more than an hour ago, and the hold on the card hasn’t changed.', metadata: { requestId: row.id }, dedup_key: `gig-late-fee:${row.id}` }).catch(() => null);
    }
  }
  return settled;
}

module.exports = { SWITCH, PRIVATE, isOn, isOnFor, isAsked, toldFor, besideReasons, reviewOf, tellAdmins, settleFor, list, decide, sweep };
