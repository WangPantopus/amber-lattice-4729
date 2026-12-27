'use strict';

/**
 * A buyer and a seller discuss an item: open, offer, yes, pass, take over (docs/product/deal-agent/07-items-contract.md, section 9). A person needs
 * no instruction and no AI for any of it, and what Pantopus sends for someone (run.js) goes through the same steps. Nothing here makes,
 * changes or accepts an offer on the listing: the buyer sends the settled terms themself, and the seller accepts them.
 */

const logger = require('../../../../utils/logger');
const supabaseAdmin = require('../../../../config/supabaseAdmin');
const { isFeatureEnabled, isFeatureEnabledOrThrow } = require('../../../featureFlagService');
const blockService = require('../../../blockService');
const pauses = require('../../../ai/pauses');
const words = require('../../words');
const dealStore = require('../../store');
const { DealError, itemsOn, itemDealsOn } = require('../../switches');
const { NEGOTIATION, OFFER_MS, accountOf } = require('../../talk/talks');
const facts = require('../facts');
const handoff = require('../handoff');
const offers = require('../offers');
const packet = require('./packet');
const store = require('./store');
const view = require('./view');
const tell = require('./tell');

const OPENED_A_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const items = () => require('../listing');

const talkOn = async (user) => (await Promise.all([itemsOn(user), isFeatureEnabled(NEGOTIATION, user)])).every(Boolean);
/** For a job: a switch that can't be read stops this run, and says nothing about the switch. */
const talkOnOrThrow = async (user) => (await Promise.all([itemsOn(user), isFeatureEnabledOrThrow(NEGOTIATION, user)])).every(Boolean);
const off = () => new DealError(404, 'NEGOTIATION_OFF', 'Not found');

// ─── Who is asking, and about what ─────────────────────────────────────────

async function sideOf(user, listingId) {
  const listing = await items().read(listingId);
  return { listing, role: listing.user_id === user.id ? 'seller' : 'buyer', sender: user.id, user };
}
/** One negotiation for one of its two sides: anyone else's doesn't exist. Works with the switch off, so that what is under way can end. */
async function open(user, listingId, talkId) {
  const [side, thread] = await Promise.all([sideOf(user, listingId), store.find(talkId)]);
  if (!thread || thread.subject_id !== side.listing.id || store.personOn(thread, side.role) !== side.sender) throw store.refusal('NOT_FOUND');
  return { ...side, thread, steps: (await store.stepsOf([thread])).get(thread.id) };
}

/** The instruction that speaks for this person here, or null: a seller's for the item, a buyer's only where it made an offer. Their own only. */
async function agentOf({ user, listing, thread, role }) {
  let rule = null;
  if (role === 'seller') rule = await dealStore.forListing(user.id, listing.id);
  else if (thread) {
    const mine = (await dealStore.mine(user.id)).filter((one) => one.config.role === 'buyer');
    if (mine.length) {
      const { data, error } = await supabaseAdmin.from('DealProposal').select('rule_id').eq('thread_id', thread.id).not('rule_id', 'is', null).in('rule_id', mine.map((one) => one.id)).limit(1);
      if (error) throw new Error(`Offers read failed: ${error.message}`);
      rule = mine.find((one) => one.id === data?.[0]?.rule_id) || null;
    }
  }
  if (!rule) return null;
  if (rule.config.level !== 'negotiate') return role === 'seller' ? { rule, on: false } : null;
  const runs = rule.enabled && !dealStore.isOver(rule) && !(thread && store.manualAt(thread, role)) && !(await pauses.isPaused(user.id)) && await itemDealsOn(user) && await talkOn(user);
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
  const [agent, on, sends] = await Promise.all([agentOf(ctx), talkOn(ctx.user), itemsOn(ctx.user)]);
  const home = ctx.role === 'buyer' && ctx.listing.handoff?.delivery ? await items().homeOf(ctx.sender) : null;
  return view.page({ ...ctx, on, sends, home, agent, why: await whyOf(agent, ctx.thread) });
}
/** GET /api/listings/:id/talks/:talkId */
const read = async (user, listingId, talkId) => pageOf(await open(user, listingId, talkId));

/** GET /api/listings/:id/talks: the seller's list, or the buyer's own one, and whether a buyer can start one. */
async function list(user, listingId, at = new Date()) {
  const { listing, role, sender } = await sideOf(user, listingId);
  const threads = role === 'seller' ? await store.ofListing(listing.id) : [await store.ofPair(listing.id, sender)].filter(Boolean);
  const on = await talkOn(user);
  if (!on && !threads.length) throw off();
  if (role === 'buyer' && !threads.length) await items().readFor(user.id, listing.id);
  return { listing_id: listing.id, you: role, talks: await listed(listing, threads, role, at, { on }), start: role === 'buyer' && on && !threads.length ? await startOf(listing, sender, at) : null };
}
async function listed(listing, threads, role, at, { on = true } = {}) {
  const steps = await store.stepsOf(threads);
  const [people, sent] = await Promise.all([view.peopleOf(threads.map((thread) => store.personOn(thread, store.other(role)))), view.sentFor(threads, steps)]);
  return Promise.all(threads.filter((thread) => steps.get(thread.id).length).map((thread) => view.listItem(listing, thread, steps.get(thread.id), { role, them: people.get(store.personOn(thread, store.other(role))), sent: sent.get(thread.id) || null, on, at })));
}

/** Whether these two can discuss this item now: for sale at a price, neither blocked, the switch on both sides. */
async function reachable(listing, buyerId) {
  if (!view.talkable(listing) || await blockService.isBlocked(listing.user_id, buyerId)) return false;
  const [buyer, seller] = await Promise.all([accountOf(buyerId), accountOf(listing.user_id)]);
  return Boolean(buyer && seller) && (await Promise.all([talkOn(buyer), talkOn(seller)])).every(Boolean);
}
/** "Suggest terms first", beside today's offer: for a buyer without an open offer on it. */
async function startOf(listing, buyerId, at) {
  if (!(await reachable(listing, buyerId))) return null;
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id').eq('listing_id', listing.id).eq('buyer_id', buyerId).in('status', ['pending', 'countered', 'accepted', 'completed']).limit(1);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  if (data?.length) return null;
  const price = Math.round(Number(listing.price) * 100);
  const way = !listing.handoff || listing.handoff.pickup ? 'pickup' : 'delivery';
  return { label: 'Suggest terms first', line: 'Talk about the price, the time and loading before you make an offer. Nothing is sold.', form: view.formFor(listing, { item_cents: price, handoff: way, window: null, loading: listing.handoff?.loading || null }, { role: 'buyer', at, home: listing.handoff?.delivery ? await items().homeOf(buyerId) : null }) };
}

// ─── A step ────────────────────────────────────────────────────────────────

/** Whether the seller's delivery comes as far as this buyer. Asked of the buyer's own steps only: a seller never learns it from a refusal. */
async function deliverable(listing, terms, buyerId) {
  if (terms.handoff !== 'delivery') return;
  offers.wayFor(listing, 'delivery', await items().homeOf(buyerId));
}

/** An offer checked against the item, with its reasons, for either side. Throws what an app shows. */
async function checked(ctx, given) {
  if (!view.talkable(ctx.listing)) throw store.refusal(ctx.listing.status === 'active' ? 'NO_COUNTER' : 'CLOSED');
  const wanted = offers.read(given);
  const { terms } = offers.build(ctx.listing, wanted, { reader: ctx.role, home: wanted.handoff === 'delivery' && ctx.role === 'buyer' ? await items().homeOf(ctx.sender) : null });
  const next = packet.wrap(terms);
  const before = view.lastOffer(ctx.steps)?.terms || null;
  const own = [...ctx.steps].reverse().find((step) => step.side === ctx.role && step.intent === 'proposal');
  // The item isn't what it was: the same price again is a new offer.
  const mine = own && !(own.facts_version != null && view.moved(ctx.listing, own)) ? own.terms : null;
  if (mine && !packet.isBetterFor(store.other(ctx.role), mine, next)) throw new DealError(422, 'NO_BETTER', `That’s not better for them than your last offer. ${ctx.role === 'buyer' ? 'Offer more' : 'Ask less'}, or change the time or who loads.`);
  return { ...next, reason_codes: packet.reasonsBetween(before, next) };
}

/** When a step runs out: a day, or sooner when the instruction that sends it ends. The database never lets it outlast the item or the hour. */
const runsOut = (rule, at) => new Date(Math.min(at + OFFER_MS, rule ? Date.parse(rule.ends_at) : Infinity)).toISOString();
const RETRIES = 2;
/** The item changed in the same moment, but not what was offered: read again and written once more. */
async function withFresh(ctx, write) {
  for (let round = 0; ; round += 1) {
    try { return await write(ctx.listing); } catch (err) {
      if (err.kind !== 'FACTS_CHANGED' || round >= RETRIES) throw err;
      const listing = await items().read(ctx.listing.id);
      const table = view.lastOffer(ctx.steps);
      if (listing.facts_version === ctx.listing.facts_version || (table && view.moved(listing, table))) throw err;
      ctx.listing = listing;
    }
  }
}
/** Writes one step and tells whoever has to know, in that order. The one way in for a person's tap and for an instruction. */
async function write(ctx, { terms, requestId, revision, opening = null, rule = null, at = Date.now() }) {
  const done = await withFresh(ctx, (listing) => store.propose({ listing, sender: ctx.sender, counterparty: ctx.counterparty, revision, requestId, terms, digest: packet.digest(terms, facts.movedAt(listing)), expiresAt: runsOut(rule, at), rule, opening }));
  return finished(ctx, done, { intent: 'proposal', rule });
}
async function say(ctx, { answer, requestId, revision, rule = null }) {
  const done = await withFresh(ctx, (listing) => store.answer({ listing, threadId: ctx.thread.id, sender: ctx.sender, revision, requestId, say: answer, rule }));
  return finished(ctx, done, { intent: answer, rule });
}
async function finished(ctx, done, { intent, rule }) {
  const { thread } = done;
  const steps = (await store.stepsOf([thread])).get(thread.id);
  const next = { ...ctx, thread, steps };
  if (!done.reused) logger.info('deals.item_talk', { threadId: thread.id, revision: thread.revision, intent, turn: done.proposal.turn, automatic: Boolean(rule), state: thread.state });
  await tell.step(next, steps.find((step) => step.id === done.proposal.id)).catch((err) => logger.warn('deals.talk_not_told', { threadId: thread.id, error: err.message }));
  return { ...next, reused: done.reused };
}
async function mayWrite(ctx) {
  if (!(await talkOn(ctx.user))) throw off();
  if (!(await reachable(ctx.listing, ctx.role === 'buyer' ? ctx.sender : ctx.counterparty))) throw view.talkable(ctx.listing) ? new DealError(409, 'NOT_REACHABLE', `They can’t answer here yet. ${ctx.role === 'seller' ? 'Counter their offer' : 'Make an offer'} instead.`) : store.refusal(ctx.listing.status === 'active' ? 'NO_COUNTER' : 'CLOSED');
}

/** The offer a seller answers, with its terms as the buyer's first turn. */
async function offerToAnswer(listing, offerId) {
  const { data: offer, error } = await supabaseAdmin.from('ListingOffer').select('id, buyer_id, amount, terms, facts_version, status, expires_at, updated_at').eq('id', offerId).eq('listing_id', listing.id).maybeSingle();
  if (error && error.code !== '22P02') throw new Error(`Offer read failed: ${error.message}`);
  if (!offer || offer.status !== 'pending' || Date.parse(offer.expires_at) <= Date.now()) throw store.refusal(offer?.status === 'countered' ? 'COUNTER_WAITING' : 'NO_BID');
  if (!offer.terms) throw new DealError(409, 'ONLY_A_PRICE', 'This offer only names a price. Counter it, or ask them in a message.');
  const terms = packet.wrap(offer.terms);
  return { offer, terms, opening: { offer_id: offer.id, offer_updated_at: offer.updated_at, terms, digest: packet.digest(terms, facts.movedAt(listing)) } };
}

/** POST /api/listings/:id/talks: a buyer's first offer, or the seller's answer to a waiting one. */
async function start(user, listingId, { request_id: requestId, offer_id: offerId = null, terms: given }) {
  const ctx = { ...(await sideOf(user, listingId)), thread: null, steps: [] };
  let opening = null;
  if (ctx.role === 'seller') {
    if (!offerId) throw store.refusal('NO_BID');
    const waiting = await offerToAnswer(ctx.listing, offerId);
    ctx.counterparty = waiting.offer.buyer_id;
    ctx.steps = [{ side: 'buyer', intent: 'proposal', terms: waiting.terms }];
    opening = waiting.opening;
  } else {
    await items().readFor(user.id, listingId);
    ctx.counterparty = ctx.listing.user_id;
  }
  // A tap that is sent again after it worked finds what it made, before anything is asked anew.
  const before = await store.ofPair(ctx.listing.id, ctx.role === 'seller' ? ctx.counterparty : ctx.sender);
  if (!before) {
    await mayWrite(ctx);
    if (ctx.role === 'buyer') await openedToday(ctx.sender);
  }
  const made = await write(ctx, { terms: await checked(ctx, given), requestId, revision: 0, opening });
  return { status: before || made.reused ? 200 : 201, talk: await pageOf(made) };
}
/** A person can start only so many in a day: nobody learns a neighborhood's prices by asking everyone. */
async function openedToday(userId) {
  const { count, error } = await supabaseAdmin.from('DealProposal').select('id', { count: 'exact', head: true }).eq('sender_id', userId).eq('turn', 1).eq('origin', 'person').gte('created_at', new Date(Date.now() - DAY_MS).toISOString());
  if (error) throw new Error(`Negotiations count failed: ${error.message}`);
  if (count >= OPENED_A_DAY) throw new DealError(429, 'TOO_MANY_TALKS', 'You’ve started a lot of these today. Make an offer, or try again tomorrow.');
}

/** POST …/offer */
async function add(user, listingId, talkId, { request_id: requestId, revision, terms: given }) {
  const ctx = await open(user, listingId, talkId);
  ctx.counterparty = store.personOn(ctx.thread, store.other(ctx.role));
  if (!ctx.counterparty) throw store.refusal('OVER');
  if (ctx.thread.revision === revision && ctx.thread.state === 'open') await mayWrite(ctx);
  // Measured against what was on the table when it was written, so that a repeated tap says the same as the first.
  const then = { ...ctx, steps: ctx.steps.filter((step) => step.revision <= revision) };
  return withNewest(ctx, async () => write(ctx, { terms: await checked(then.steps.length ? then : ctx, given), requestId, revision }));
}
/** POST …/agree and …/pass */
async function settle(user, listingId, talkId, answer, { request_id: requestId, revision }) {
  const ctx = await open(user, listingId, talkId);
  if (answer === 'agree') {
    if (!(await talkOn(user))) throw off();
    const table = view.lastOffer(ctx.steps);
    if (ctx.role === 'buyer' && ctx.thread.state === 'open' && table && !view.moved(ctx.listing, table)) await deliverable(ctx.listing, table.terms, ctx.sender);
  }
  return withNewest(ctx, () => say(ctx, { answer, requestId, revision }));
}
async function withNewest(ctx, run) {
  try {
    return { status: 200, talk: await pageOf(await run()) };
  } catch (err) {
    if (!(err instanceof DealError) || err.status !== 409) throw err;
    err.more = { ...err.more, talk: await read(ctx.user, ctx.listing.id, ctx.thread.id).catch(() => null) };
    throw err;
  }
}
/** POST …/take-over: this person writes from now on. Works with the switch off. */
async function takeOver(user, listingId, talkId) {
  const ctx = await open(user, listingId, talkId);
  const { thread } = await store.takeOver(ctx.thread.id, ctx.sender);
  return pageOf({ ...ctx, thread });
}

/** POST …/preview: what an offer would say and come to, before it is sent. Nothing is stored and nobody is told. */
async function preview(user, listingId, { talk_id: talkId = null, offer_id: offerId = null, terms: given }, at = new Date()) {
  const ctx = talkId ? await open(user, listingId, talkId) : { ...(await sideOf(user, listingId)), thread: null, steps: [] };
  if (!(await talkOn(user))) throw off();
  ctx.counterparty = ctx.thread ? store.personOn(ctx.thread, store.other(ctx.role)) : ctx.listing.user_id;
  if (!talkId && ctx.role === 'seller') {
    if (!offerId) throw store.refusal('NO_BID');
    const waiting = await offerToAnswer(ctx.listing, offerId);
    ctx.counterparty = waiting.offer.buyer_id;
    ctx.steps = [{ side: 'buyer', intent: 'proposal', terms: waiting.terms }];
  } else if (!talkId) await items().readFor(user.id, listingId);
  const terms = await checked(ctx, given);
  const now = words.at(at, handoff.zoneOf(ctx.listing));
  const them = (await view.peopleOf([ctx.counterparty])).get(ctx.counterparty) || view.NOBODY;
  const { rule } = (await agentOf(ctx)) || {};
  const left = view.turnsLeft(ctx.steps, ctx.role) - 1;
  return {
    title: `Your offer to ${them.first}`, offer: view.offerView(ctx.listing, terms, { role: ctx.role, before: view.lastOffer(ctx.steps)?.terms || null, now }), money: await view.moneyFor(ctx.listing, terms, { role: ctx.role, deal: rule }),
    note: 'For discussion. Nothing is sold.', turns_line: left > 0 ? 'You can make one more offer after this.' : 'This is your last offer. After it you can still say yes or pass.', button: `Send ${words.dollars(terms.total_cents)} to ${them.first}`,
  };
}

// ─── From settled terms to an offer ────────────────────────────────────────

/**
 * What a buyer's offer says when they send what was settled: `talk` names it, and everything the seller relies on comes from the record, not
 * from the app: { terms, amount, facts_version, expires_at }. The routes for offers do the rest, as for any offer.
 */
async function settledFor(user, listing, talk, now = Date.now()) {
  const ctx = await open(user, listing.id, talk.id);
  if (ctx.role !== 'buyer' || ctx.thread.state !== 'agreed' || ctx.thread.agreed_revision !== talk.revision || Date.parse(ctx.thread.expires_at) <= now) throw store.refusal(ctx.thread.state === 'agreed' ? 'EXPIRED' : 'OVER');
  const step = ctx.steps.find((one) => one.revision === ctx.thread.agreed_revision);
  if (view.moved(listing, step)) throw store.refusal('FACTS_CHANGED');
  await deliverable(listing, step.terms, ctx.sender);
  return { terms: packet.asOffer(step.terms), amount: step.terms.total_cents / 100, facts_version: listing.facts_version, expires_at: new Date(Math.min(now + offers.OPEN_MS, Date.parse(step.terms.window.start))).toISOString() };
}

/** For the seller's inbox: each negotiation as a list item, by buyer: Map(buyer id → item). */
async function forInbox(listing, at = new Date(), { on = true } = {}) {
  const threads = await store.ofListing(listing.id);
  if (!threads.length) return new Map();
  const list = await listed(listing, threads, 'seller', at, { on });
  const byId = new Map(list.map((one) => [one.id, one]));
  return new Map(threads.filter((thread) => byId.has(thread.id)).map((thread) => [store.personOn(thread, 'buyer'), byId.get(thread.id)]));
}

/**
 * "Suggest a change", for a seller on each waiting offer: Map(offer id → { label, form }). Only where `start` would take it: an offer with terms that
 * waits, from somebody who can answer, and no discussion with them before (one for two people and an item, also when it is over).
 */
async function proposalsFor(listing, list, talking, at = new Date()) {
  if (!view.talkable(listing)) return new Map();
  const waiting = list.filter((offer) => offer.status === 'pending' && offer.terms && Date.parse(offer.expires_at) > at.getTime() && !facts.isOutdated(listing, offer));
  const had = new Set((await store.ofListing(listing.id)).map((thread) => store.personOn(thread, 'buyer')));
  const open = await Promise.all(waiting.map(async (offer) => !talking.has(offer.buyer_id) && !had.has(offer.buyer_id) && reachable(listing, offer.buyer_id)));
  return new Map(waiting.filter((_offer, i) => open[i]).map((offer) => [offer.id, { label: 'Suggest a change', form: view.formFor(listing, packet.wrap(offer.terms), { role: 'seller', at }) }]));
}

module.exports = { proposalsFor, talkOn, talkOnOrThrow, off, sideOf, open, read, list, listed, start, add, settle, takeOver, preview, settledFor, forInbox, reachable, checked, write, say, agentOf, offerToAnswer };
