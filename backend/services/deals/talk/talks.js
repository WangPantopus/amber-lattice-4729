'use strict';

/**
 * Two people discuss a task: open, offer, ask, answer, yes, pass, take over (docs/product/deal-agent/05-negotiation-contract.md). A person needs no
 * instruction and no AI for any of it, and what Pantopus sends for someone (run.js) goes through the same steps. Nothing here places,
 * changes or takes a bid: the helper sends the settled terms as a bid themself, and the poster books it themself.
 */

const crypto = require('node:crypto');
const logger = require('../../../utils/logger');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const { isFeatureEnabled, isFeatureEnabledOrThrow } = require('../../featureFlagService');
const { hasPermission } = require('../../../utils/businessPermissions');
const { onBusinessSide } = require('../../chatBusinessAccess');
const blockService = require('../../blockService');
const gigEligibility = require('../../gigEligibility');
const gigPriceRules = require('../../gigPriceRules');
const pauses = require('../../ai/pauses');
const { DealError, GIG_SCOPE, dealsOn, gigsOpen } = require('../switches');
const compare = require('../compare');
const words = require('../words');
const places = require('../places');
const dealStore = require('../store');
const packet = require('./packet');
const store = require('./store');
const view = require('./view');
const tell = require('./tell');

const NEGOTIATION = 'deal_negotiation';
const OFFER_MS = 24 * 60 * 60 * 1000;
const OPENED_A_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const talkOn = async (user) => gigsOpen() && (await Promise.all([GIG_SCOPE, NEGOTIATION].map((name) => isFeatureEnabled(name, user)))).every(Boolean);
/** For a job: a switch that can't be read stops this run, and says nothing about the switch. */
const talkOnOrThrow = async (user) => gigsOpen() && (await Promise.all([GIG_SCOPE, NEGOTIATION].map((name) => isFeatureEnabledOrThrow(name, user)))).every(Boolean);
const off = () => new DealError(404, 'NEGOTIATION_OFF', 'Not found');

async function accountOf(userId) {
  const { data, error } = await supabaseAdmin.from('User').select('id, role').eq('id', userId).maybeSingle();
  if (error) throw new Error(`Account read failed: ${error.message}`);
  return data;
}

// ─── Who is asking, and about what ─────────────────────────────────────────

const manages = async (gig, userId) => gig.user_id === userId || hasPermission(gig.user_id, userId, 'gigs.manage').catch(() => false);

/** The task and this person's side of it. `sender`: the account that speaks, a business's for whoever manages its tasks. */
async function sideOf(user, gigId) {
  const gig = await compare.readGig(gigId);
  const owns = await manages(gig, user.id);
  return { gig, role: owns ? 'poster' : 'helper', sender: owns ? gig.user_id : user.id };
}

/** One negotiation for one of its two sides: anyone else's doesn't exist. Works with the switch off, so that what is under way can end. */
async function open(user, gigId, talkId) {
  const [side, thread] = await Promise.all([sideOf(user, gigId), store.find(talkId)]);
  if (!thread || thread.subject_id !== side.gig.id || store.personOn(thread, side.role) !== side.sender) throw store.refusal('NOT_FOUND');
  return { ...side, user, thread, steps: (await store.stepsOf([thread])).get(thread.id) };
}

/** Why this helper couldn't take the task in the end: the same checks as a bid's, so nobody discusses what they can't send. */
async function helperRefusal(gig, helperId) {
  if (await onBusinessSide(gig.user_id, helperId)) return new DealError(400, 'OWN_TASK', 'You can’t take your own task.');
  if (await blockService.isBlocked(gig.user_id, helperId)) return new DealError(403, 'GIG_BID_BLOCKED', 'Cannot bid on this task');
  const refused = await gigEligibility.takeRefusal(helperId, gig);
  if (refused) return new DealError(refused.status, refused.body.code, refused.body.error);
  const { data, error } = await supabaseAdmin.from('StripeAccount').select('stripe_account_id').eq('user_id', helperId).maybeSingle();
  if (error) return new DealError(503, 'ELIGIBILITY_UNAVAILABLE', 'We couldn’t check this right now. Please try again.');
  return data?.stripe_account_id ? null : new DealError(400, 'payout_onboarding_required', 'Set up how you get paid first. Open your Wallet to do it.');
}

// ─── This person's own instruction ─────────────────────────────────────────

/**
 * The instruction that speaks for this person here, or null: a poster's for the task, a helper's only where it made the first offer.
 * `on`: it may still write. Only ever the reader's own.
 */
async function agentOf({ user, gig, thread, role }) {
  let rule = null;
  if (role === 'poster') rule = await dealStore.forGig(user.id, gig.id);
  else {
    const mine = (await dealStore.mine(user.id)).filter((one) => one.config.role === 'helper');
    if (mine.length && thread) {
      const { data, error } = await supabaseAdmin.from('DealProposal').select('rule_id').eq('thread_id', thread.id).not('rule_id', 'is', null).in('rule_id', mine.map((one) => one.id)).limit(1);
      if (error) throw new Error(`Offers read failed: ${error.message}`);
      rule = mine.find((one) => one.id === data?.[0]?.rule_id) || null;
    }
  }
  if (!rule || rule.config.level !== 'negotiate') return rule && role === 'poster' ? { rule, on: false } : null;
  const runs = rule.enabled && !dealStore.isOver(rule) && !(thread && store.manualAt(thread, role)) && !(await pauses.isPaused(user.id)) && await dealsOn(user) && await talkOn(user);
  return { rule, on: runs };
}

/** What this person's instruction did here and why, from its own history: [{ revision, at, line }]. */
async function whyOf(agent, thread) {
  if (!agent) return [];
  const { data, error } = await supabaseAdmin.from('AgentRequest').select('outcome, closed_at').eq('rule_id', agent.rule.id).eq('user_id', agent.rule.user_id).eq('outcome->>talk_id', thread.id).order('closed_at', { ascending: true }).limit(20);
  if (error) throw new Error(`Negotiation history read failed: ${error.message}`);
  return (data || []).filter((run) => run.outcome.line).map((run) => ({ revision: run.outcome.revision ?? null, at: new Date(run.closed_at).toISOString(), line: run.outcome.line }));
}

async function pageOf(ctx) {
  const [agent, on] = await Promise.all([agentOf(ctx), talkOn(ctx.user)]);
  return view.page({ ...ctx, on, userId: ctx.role === 'poster' ? ctx.gig.user_id : ctx.user.id, agent, why: await whyOf(agent, ctx.thread) });
}
/** GET /api/gigs/:gigId/talks/:id */
const read = async (user, gigId, talkId) => pageOf(await open(user, gigId, talkId));

/** GET /api/gigs/:gigId/talks: the poster's list, or the helper's own one, and whether a helper can start one. With the switch off: what is still under way, or nothing. */
async function list(user, gigId, at = new Date()) {
  const { gig, role, sender } = await sideOf(user, gigId);
  const threads = role === 'poster' ? await store.ofGig(gig.id) : [await store.ofPair(gig.id, sender)].filter(Boolean);
  const on = await talkOn(user);
  if (!on && !threads.length) return { gig_id: gig.id, you: role, talks: [], start: null };
  const [steps, people] = await Promise.all([store.stepsOf(threads), view.peopleOf(threads.map((thread) => store.personOn(thread, view.other(role))), { gig: role === 'poster' ? gig : null })]);
  const bids = await view.bidsFor(new Map([[gig.id, gig]]), threads, steps);
  const talks = threads.filter((thread) => steps.get(thread.id).length)
    .map((thread) => view.listItem(gig, thread, steps.get(thread.id), { role, them: people.get(store.personOn(thread, view.other(role))), bid: sentFor(bids, thread), on, at }));
  return { gig_id: gig.id, you: role, talks, start: role === 'helper' && on && !threads.length ? await startOf(gig, sender) : null };
}

/** The bid that says what was settled, or null. */
const sentFor = (bids, thread) => (bids.get(thread.id)?.settled ? bids.get(thread.id).bid : null);

/** "Suggest terms first", beside today's "Send a bid": for a helper without a bid, on a task that takes bids, with someone who can answer. */
async function startOf(gig, helperId) {
  if (!view.talkable(gig) || !(await talkOn(await accountOf(gig.user_id)))) return null;
  const { data, error } = await supabaseAdmin.from('GigBid').select('id').eq('gig_id', gig.id).eq('user_id', helperId).in('status', view.LIVE).limit(1);
  if (error) throw new Error(`Bid read failed: ${error.message}`);
  if (data?.length || (await helperRefusal(gig, helperId))) return null;
  const minutes = Number(gig.estimated_duration) > 0 ? Math.round(Number(gig.estimated_duration) * 60) : null;
  const { terms, ...form } = view.formFor(gig, { total_cents: null, window: null, duration_minutes: minutes, answers: require('../scope').asked(gig).map((item) => ({ key: item.key, answer: 'included' })), extras: [] }, 'helper');
  return { label: 'Suggest terms first', line: 'Talk about price, time and what’s included before you bid. Nothing is booked.', form: { terms, ...form } };
}

// ─── A step ────────────────────────────────────────────────────────────────

/** The bid a poster's first offer answers, with its terms as the helper's first turn. */
async function bidToAnswer(gig, bidId) {
  const { data: bid, error } = await supabaseAdmin.from('GigBid').select('id, user_id, bid_amount, status, expires_at, updated_at, starts_at, ends_at, scope, scope_version').eq('id', bidId).eq('gig_id', gig.id).maybeSingle();
  if (error && error.code !== '22P02') throw new Error(`Bid read failed: ${error.message}`);
  if (!bid || bid.status !== 'pending') throw store.refusal(bid?.status === 'countered' ? 'COUNTER_WAITING' : 'NO_BID');
  const terms = packet.fromBid(gig, bid);
  return { bid, terms, opening: { bid_id: bid.id, bid_updated_at: bid.updated_at, terms, digest: packet.digest(terms, bid.scope_version ?? 1) } };
}

/** What an offer is measured against: { before (on the table), mine (the sender's own last), steps }. */
function standingOf(ctx) {
  const table = view.lastOffer(ctx.steps);
  const mine = [...ctx.steps].reverse().find((step) => step.side === ctx.role && step.intent === 'proposal');
  return { before: table?.terms || null, mine: mine?.terms || null };
}

/** An offer checked against the task, with its reasons, for either side. Throws what an app shows. */
function checked(ctx, given) {
  if (!view.talkable(ctx.gig)) {
    const passed = Date.parse(ctx.gig.deadline || '') <= Date.now();
    throw store.refusal(ctx.gig.status !== 'open' || passed ? 'CLOSED' : view.endsAt(ctx.gig) <= Date.now() ? 'STARTED' : 'NO_COUNTER');
  }
  const terms = packet.build(ctx.gig, packet.read(packet.termsSchema, given));
  const { before, mine } = standingOf(ctx);
  if (mine && !packet.isBetterFor(view.other(ctx.role), mine, terms)) {
    throw new DealError(422, 'NO_BETTER', `That’s not better for them than your last offer. ${ctx.role === 'poster' ? 'Offer more' : 'Ask less'}, or change the time or what’s included.`);
  }
  return { ...terms, reason_codes: packet.reasonsBetween(before, terms) };
}

/** When a step runs out: a day, or sooner when the instruction that sends it ends. The database never lets it outlast the task or the bid. */
const runsOut = (rule, at) => new Date(Math.min(at + OFFER_MS, rule ? Date.parse(rule.ends_at) : Infinity)).toISOString();

/** Writes one step and tells whoever has to know, in that order. The one way in for a person's tap and for an instruction. */
async function write(ctx, { intent, terms, requestId, revision, opening = null, rule = null, at = Date.now() }) {
  const version = ctx.gig.scope_version ?? 1;
  const digest = intent === 'question' ? crypto.createHash('sha256').update(JSON.stringify(terms)).digest('hex') : packet.digest(terms, version);
  const done = await store.propose({
    gigId: ctx.gig.id, sender: ctx.sender, counterparty: ctx.counterparty, revision, requestId, intent, terms, digest, factsVersion: version, expiresAt: runsOut(rule, at), rule, opening,
  });
  return finished(ctx, done, { intent, rule });
}
async function say(ctx, { answer, requestId, revision, rule = null }) {
  const done = await store.answer({ threadId: ctx.thread.id, sender: ctx.sender, revision, requestId, say: answer, factsVersion: ctx.gig.scope_version ?? 1, rule });
  return finished(ctx, done, { intent: answer, rule });
}
async function finished(ctx, done, { intent, rule }) {
  const thread = { ...done.thread };
  const steps = (await store.stepsOf([thread])).get(thread.id);
  const next = { ...ctx, thread, steps };
  if (!done.reused) {
    logger.info('deals.talk', { threadId: thread.id, revision: thread.revision, intent, turn: done.proposal.turn, automatic: Boolean(rule), state: thread.state });
    tell.changed(ctx.gig.id);
  }
  // Also after a retry: a notice has an id of its own, so it goes out once whether or not the first try got that far.
  await tell.step(next, steps.find((step) => step.id === done.proposal.id)).catch((err) => logger.warn('deals.talk_not_told', { threadId: thread.id, error: err.message }));
  return { ...next, reused: done.reused };
}

/** For a person's own step: they, and whoever has to read it, have this. */
async function mayWrite(user, role, counterparty) {
  const [mine, theirs] = await Promise.all([talkOn(user), accountOf(counterparty).then((account) => account && talkOn(account))]);
  if (!mine) throw off();
  if (!theirs) throw new DealError(409, 'NOT_REACHABLE', `They can’t answer offers here yet. ${role === 'poster' ? 'Ask for a change on the bid' : 'Send a bid'} instead.`);
}
/** Whether the helper could take the task. Why not is theirs to know: a poster only hears that they can't. */
async function helperCan(gig, helperId, role) {
  const refused = await helperRefusal(gig, helperId);
  if (!refused) return;
  if (role === 'helper' || refused.status === 503) throw refused;
  throw new DealError(409, 'NOT_REACHABLE', 'They can’t take this task right now.');
}

/** POST /api/gigs/:gigId/talks: a helper's first offer, or the poster's answer to a waiting bid (an offer, or `about` for a question). */
async function start(user, gigId, { request_id: requestId, bid_id: bidId = null, terms: given = null, about = null }) {
  const side = await sideOf(user, gigId);
  const ctx = { ...side, user, thread: null, steps: [] };
  let opening = null;
  if (side.role === 'poster') {
    if (!bidId) throw store.refusal('NO_BID');
    const waiting = await bidToAnswer(side.gig, bidId);
    ctx.counterparty = waiting.bid.user_id;
    ctx.steps = [{ side: 'helper', intent: 'proposal', terms: waiting.terms }];
    opening = waiting.opening;
  } else ctx.counterparty = side.gig.user_id;
  // A tap that is sent again after it worked finds what it made, before anything is asked anew.
  const before = await store.ofPair(side.gig.id, side.role === 'poster' ? ctx.counterparty : side.sender);
  if (!before) {
    await mayWrite(user, side.role, ctx.counterparty);
    await helperCan(side.gig, side.role === 'poster' ? ctx.counterparty : side.sender, side.role);
    if (side.role === 'helper') await openedToday(side.sender);
  }
  if (about) {
    if (side.role !== 'poster') throw store.refusal('NOTHING_TO_ANSWER');
    return result(await write(ctx, { intent: 'question', terms: questionOf(side.gig, ctx.steps[0].terms, about), requestId, revision: 0, opening }), before);
  }
  return result(await write(ctx, { intent: 'proposal', terms: checked(ctx, given), requestId, revision: 0, opening }), before);
}
const result = async (ctx, before) => ({ status: before || ctx.reused ? 200 : 201, talk: await pageOf(ctx) });

/** A person can start only so many in a day: nobody learns a neighborhood's prices by asking everyone. */
async function openedToday(userId) {
  const { count, error } = await supabaseAdmin.from('DealProposal').select('id', { count: 'exact', head: true }).eq('sender_id', userId).eq('turn', 1).eq('origin', 'person').gte('created_at', new Date(Date.now() - DAY_MS).toISOString());
  if (error) throw new Error(`Negotiations count failed: ${error.message}`);
  if (count >= OPENED_A_DAY) throw new DealError(429, 'TOO_MANY_TALKS', 'You’ve started a lot of these today. Send a bid, or try again tomorrow.');
}

/** What is asked, only from what the offer leaves open: ids from `can_ask`. */
function questionOf(gig, offer, about) {
  const points = packet.openPoints(gig, offer);
  const ask = [...new Set(about)].map((id) => points.find((item) => (item.key || item.kind) === id));
  if (!ask.length || ask.some((item) => !item)) throw new DealError(422, 'NOTHING_OPEN', 'They’ve already said that. Look at the offer again.');
  return { schema: 1, ask };
}

/** A step in a discussion that is there: `kind` offer, ask or answer. A stale revision answers with the newest page beside the refusal. */
async function add(user, gigId, talkId, kind, { request_id: requestId, revision, terms: given, about, answer }) {
  const ctx = await open(user, gigId, talkId);
  ctx.counterparty = store.personOn(ctx.thread, view.other(ctx.role));
  if (!ctx.counterparty) throw store.refusal('OVER');
  // The same tap again is answered before anything is checked anew: the task may have moved on since. One that is over says only that.
  if (ctx.thread.revision === revision && ctx.thread.state === 'open') {
    await mayWrite(user, ctx.role, ctx.counterparty);
    if (ctx.role === 'helper') await helperCan(ctx.gig, ctx.sender, 'helper');
  }
  const table = view.lastOffer(ctx.steps);
  return withNewest(ctx, async () => {
    if (kind === 'ask') return write(ctx, { intent: 'question', terms: questionOf(ctx.gig, table.terms, about), requestId, revision });
    if (kind === 'answer') {
      const last = ctx.steps.find((step) => step.revision === revision) || ctx.steps[ctx.steps.length - 1];
      if (last.intent !== 'question') throw store.refusal('NOTHING_TO_ANSWER');
      const offer = view.lastOffer(ctx.steps.filter((step) => step.revision < last.revision));
      const terms = packet.answered(ctx.gig, offer.terms, last.terms.ask, packet.read(packet.answerSchema, answer));
      return write(ctx, { intent: 'answer', terms: { ...terms, reason_codes: [] }, requestId, revision });
    }
    // Measured against what was on the table when it was written, so that a repeated tap says the same as the first.
    const then = { ...ctx, steps: ctx.steps.filter((step) => step.revision <= revision) };
    return write(ctx, { intent: 'proposal', terms: checked(then.steps.length ? then : ctx, given), requestId, revision });
  });
}
/** POST …/agree and …/pass */
async function settle(user, gigId, talkId, answer, { request_id: requestId, revision }) {
  const ctx = await open(user, gigId, talkId);
  if (answer === 'agree') {
    if (!(await talkOn(user))) throw off();
    if (ctx.role === 'helper' && ctx.thread.state === 'open') await helperCan(ctx.gig, ctx.sender, 'helper');
  }
  return withNewest(ctx, () => say(ctx, { answer, requestId, revision }));
}
async function withNewest(ctx, run) {
  try {
    return { status: 200, talk: await pageOf(await run()) };
  } catch (err) {
    if (!(err instanceof DealError) || err.status !== 409) throw err;
    err.more = { ...err.more, talk: await read(ctx.user, ctx.gig.id, ctx.thread.id).catch(() => null) };
    throw err;
  }
}

/** POST …/take-over: this person writes from now on. Works with the switch off. */
async function takeOver(user, gigId, talkId) {
  const ctx = await open(user, gigId, talkId);
  const { thread } = await store.takeOver(ctx.thread.id, ctx.sender);
  // Another open screen says that Pantopus answers here.
  tell.changed(ctx.gig.id);
  return pageOf({ ...ctx, thread });
}

/** POST …/preview: what an offer would say and come to, before it is sent. Nothing is stored and nobody is told. */
async function preview(user, gigId, { talk_id: talkId = null, bid_id: bidId = null, terms: given }, at = new Date()) {
  const ctx = talkId ? await open(user, gigId, talkId) : { ...(await sideOf(user, gigId)), user, thread: null, steps: [] };
  if (!(await talkOn(user))) throw off();
  let helperId = ctx.role === 'helper' ? ctx.sender : ctx.thread && store.personOn(ctx.thread, 'helper');
  if (!talkId && ctx.role === 'poster') {
    if (!bidId) throw store.refusal('NO_BID');
    const waiting = await bidToAnswer(ctx.gig, bidId);
    helperId = waiting.bid.user_id;
    ctx.steps = [{ side: 'helper', intent: 'proposal', terms: waiting.terms }];
  }
  const terms = checked(ctx, given);
  const now = words.at(at, places.gigZone(ctx.gig));
  const themId = ctx.role === 'poster' ? helperId : ctx.gig.user_id;
  const them = (await view.peopleOf([themId])).get(themId) || view.NOBODY;
  const { rule } = (await agentOf(ctx)) || {};
  const left = view.turnsLeft(ctx.steps, ctx.role) - 1;
  return {
    title: `Your offer to ${them.first}`, offer: view.offerView(ctx.gig, { terms }, { role: ctx.role, name: them.first, before: view.lastOffer(ctx.steps)?.terms, now }),
    money: await view.moneyFor(ctx.gig, terms, { role: ctx.role, userId: ctx.sender, deal: rule, at }),
    note: 'For discussion. Nothing is booked.', turns_line: left > 0 ? 'You can make one more offer after this.' : 'This is your last offer. After it you can still say yes or pass.',
    button: `Send ${words.dollars(terms.total_cents)} to ${them.first}`,
  };
}

// ─── From settled terms to a bid ───────────────────────────────────────────

/**
 * The body a bid is saved with when the helper sends what was settled: `body.talk` names it, and everything the poster relies on comes
 * from the record, not from the app. Without `talk` the body stays as it is. The routes for bids do the rest, as for any bid.
 */
async function bidBody(user, gigId, body) {
  if (!body.talk) return body;
  const ctx = await open(user, gigId, body.talk.id);
  if (ctx.role !== 'helper' || ctx.thread.state !== 'agreed' || ctx.thread.agreed_revision !== body.talk.revision || Date.parse(ctx.thread.expires_at) <= Date.now()) throw store.refusal(ctx.thread.state === 'agreed' ? 'EXPIRED' : 'OVER');
  const offer = ctx.steps.find((step) => step.revision === ctx.thread.agreed_revision);
  const settled = packet.asBid(offer.terms);
  const { talk: _talk, amount: _amount, ...rest } = body;
  return { ...rest, ...settled, scope: { version: offer.facts_version, ...settled.scope } };
}

// ─── For Compare bids ──────────────────────────────────────────────────────

/** What Compare bids shows of them: { byHelper: Map(helper id → { id, line, link, … }), others: list items of people without a bid }. */
async function forCompare(gig, bids, at = new Date(), { on = true } = {}) {
  const threads = await store.ofGig(gig.id);
  if (!threads.length) return { byHelper: new Map(), others: [] };
  const steps = await store.stepsOf(threads);
  const helpers = new Set(bids.map((bid) => bid.user_id));
  const without = threads.filter((thread) => ['open', 'agreed'].includes(thread.state) && Date.parse(thread.expires_at) > at.getTime() && !helpers.has(store.personOn(thread, 'helper')));
  const people = await view.peopleOf(without.map((thread) => store.personOn(thread, 'helper')), { gig });
  const sent = await view.bidsFor(new Map([[gig.id, gig]]), threads, steps);
  const item = (thread, them) => view.listItem(gig, thread, steps.get(thread.id), { role: 'poster', them, bid: sentFor(sent, thread), on, at });
  const byHelper = new Map(threads.filter((thread) => helpers.has(store.personOn(thread, 'helper'))).map((thread) => {
    const { id, badge, state, waiting_on: waiting, status_line: line, link } = item(thread, null);
    return [store.personOn(thread, 'helper'), { id, badge, state, waiting_on: waiting, line: line.replace(/Someone/g, compare.firstName(bids.find((bid) => bid.user_id === store.personOn(thread, 'helper')))), link }];
  }));
  return { byHelper, others: without.map((thread) => item(thread, people.get(store.personOn(thread, 'helper')))) };
}
/** Which of these helpers can be sent an offer: on a task that takes one, with the switch on their side. */
async function reachable(gig, helperIds) {
  if (!view.talkable(gig)) return new Set();
  const on = await Promise.all(helperIds.map(async (id) => ((await accountOf(id).then((account) => account && talkOn(account))) ? id : null)));
  return new Set(on.filter(Boolean));
}

module.exports = {
  NEGOTIATION, OFFER_MS, talkOn, talkOnOrThrow, off, accountOf, sideOf, open, read, list, start, add, settle, takeOver, preview, bidBody, forCompare, reachable, sentFor, helperRefusal, bidToAnswer, checked, write, say, agentOf,
  priceStyle: gigPriceRules.priceStyle,
};
