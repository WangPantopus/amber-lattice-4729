'use strict';

/**
 * Pantopus speaking for a buyer or a seller about an item, inside the instruction they reviewed (docs/product/deal-agent/07-items-contract.md,
 * section 9). It works for one side at a time, from that side's own instruction, the offers both can see and that side's own facts.
 * engine.js decides, the owner's limit answers only yes or no, and talks.js writes the step the way a person's tap is written. The
 * database asks once more, under its locks, that the instruction still runs.
 *
 * Every answer comes the same time after the offer, whatever it is. It never makes an offer on the listing, accepts one, pays or writes a
 * word of its own.
 */

const supabaseAdmin = require('../../../../config/supabaseAdmin');
const logger = require('../../../../utils/logger');
const stripeService = require('../../../../stripe/stripeService');
const pauses = require('../../../ai/pauses');
const standing = require('../../../ai/rules');
const { DEAL_LEARNING, DealError, onNow } = require('../../switches');
const dealStore = require('../../store');
const words = require('../../words');
const handoff = require('../handoff');
const find = require('../find');
const offers = require('../offers');
const inbox = require('../inbox');
const packet = require('./packet');
const engine = require('./engine');
const store = require('./store');
const talks = require('./talks');
const { NEGOTIATION } = require('../../talk/talks');
const view = require('./view');
const tell = require('./tell');

const ANSWER_AFTER_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PROBE_MS = 7 * DAY_MS;
const PROBES = 3;
const STEPS_A_DAY = 20;
const AT_ONCE = 3;
// Pantopus suggests no hour sooner than this: the offer has to be read, answered, sent and accepted first.
const LEAD_MS = 2 * 60 * 60 * 1000;
// An item that asks more than their limit is still worth a word when it asks at most this much more.
const REACH = 1.5;
const negotiates = (row) => row.config.level === 'negotiate';

// ─── One side's own facts ──────────────────────────────────────────────────

/** The owner's own limit, asked as a yes or no: nobody who asks sees the number. */
const buyerAllows = (config) => (terms) => terms.total_cents <= (config.limit_cents ?? Math.max(config.last_cents || 0, config.target_cents || 0) + (config.same_day_cents || 0));
const sellerAllows = (config, rate) => (terms) => (config.min_net_cents ? offers.netFor(terms, rate) >= config.min_net_cents : terms.item_cents >= (config.last_cents ?? config.target_cents ?? Infinity));

/**
 * The window when it is one of the seller's and in time; else the seller's own nearest hour that is; or null. `named`: the seller named it themself in
 * this discussion, which counts as one of theirs whatever the listing says (the README, 52), as long as it is still ahead.
 */
function roomIn(listing, { by, now, named = false }) {
  const zone = handoff.zoneOf(listing);
  const until = by ? Date.parse(by) : Infinity;
  return (terms) => {
    const part = listing.handoff?.[terms.handoff];
    const window = terms.window;
    if (named && window && Date.parse(window.end) <= until && Date.parse(window.start) > now) return window;
    if (window && Date.parse(window.end) <= until && Date.parse(window.start) >= now + LEAD_MS / 2 && (!listing.handoff || handoff.inWindows(part, zone, window))) return window;
    if (!part) return null;
    const wanted = window ? Date.parse(window.start) : 0;
    const [slot] = handoff.slots(part, zone, { now: now + LEAD_MS - handoff.LEAD_MS, by: until }).sort((a, b) => Math.abs(a.start - wanted) - Math.abs(b.start - wanted) || a.start - b.start);
    return slot ? { start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString(), zone } : null;
  };
}
const isTodayAt = (listing, now) => (terms) => { const at = terms.window && words.at(terms.window.start, handoff.zoneOf(listing)); return Boolean(at) && at.hasSame(words.at(now, handoff.zoneOf(listing)), 'day'); };
const buyerStrategy = ({ target_cents: target, last_cents: last, same_day_cents: sameDay, can_load: load }) => ({ target_cents: target || null, last_cents: last || null, same_day_cents: sameDay || null, can_load: Boolean(load) });
const sellerStrategy = ({ target_cents: target, last_cents: last, loading }) => ({ target_cents: target || null, last_cents: last || null, loading: loading || null });

/** Whether another waiting offer of the seller's is better than this one, by their own strategy. */
async function beatenAt(listing, config, buyerId, rate) {
  const others = (await inbox.measured(listing, config)).filter((one) => one.current && one.reaches && one.offer.buyer_id !== buyerId);
  if (!others.length) return () => false;
  return (terms) => {
    const mine = inbox.measure({ id: '~', created_at: new Date().toISOString(), amount: terms.total_cents / 100, terms: packet.asOffer(terms) }, config, rate);
    return inbox.rank([mine, ...others], config.strategy)[0] !== mine;
  };
}

// ─── What its owner reads ──────────────────────────────────────────────────

/** Why it did what it did, in a sentence for its owner alone. It can name their limit; nothing else does. */
function ownLine(role, decision, { name, offer, config }) {
  const price = offer && words.dollars(offer.total_cents);
  const next = decision.terms && words.dollars(decision.terms.total_cents);
  const { do: what, why } = decision;
  // More for the same day is said, so that the sum is the one they allowed.
  const said = (role === 'buyer' && decision.terms && (why === 'last_offer' ? config.last_cents : config.target_cents)) || null;
  const over = said && config.same_day_cents && decision.terms.total_cents - said > 0 && decision.terms.total_cents - said <= config.same_day_cents ? decision.terms.total_cents - said : 0;
  const today = over ? ` and ${words.dollars(over)} more for the same day` : '';
  if (what === 'offer') {
    if (why === 'open') return `I suggested ${next} to ${name}, your first offer${today}.`;
    if (why === 'time') return `I suggested another time to ${name}, at ${next}.`;
    return why === 'last_offer' ? `I offered ${name} ${next}, your last offer${today}${decision.terms.loading === role && offer?.loading !== role ? ', and that you load it' : ''}.` : role === 'buyer' ? `I offered ${name} ${next}, your first offer${today}.` : `I offered ${name} ${next}, your first offer.`;
  }
  if (what === 'agree') return `I settled terms with ${name} at ${price}. Nothing is ${role === 'buyer' ? 'bought' : 'sold'}.`;
  if (what === 'pass') {
    return {
      limit: role === 'buyer' ? `I passed on ${name}’s ${price}. ${config.limit_cents ? `It’s over your ${words.dollars(config.limit_cents)} limit.` : 'It’s more than you said you’d offer.'}` : `I passed on ${name}’s ${price}. ${config.min_net_cents ? `After fees it’s under your ${words.dollars(config.min_net_cents)} minimum.` : 'It’s less than you said you’d take.'}`,
      beaten: `I passed on ${name}’s ${price}. ${role === 'buyer' ? 'Another one that fits is better.' : 'Another offer you have is better.'}`, time: `I passed on ${name}’s ${price}. It can’t change hands in time.`, loading: role === 'buyer' ? `I passed on ${name}’s ${price}. You’d have to load it.` : `I passed on ${name}’s ${price}. They don’t load it.`,
      probing: `I passed. You and ${name} have discussed several things lately without settling.`,
    }[why];
  }
  return {
    no_basis: role === 'buyer' ? `${name} asks ${price}. Choose a first offer, or answer yourself.` : `${name} offers ${price}. Choose a first offer, or answer yourself.`, beaten: `${name}’s ${price} fits, but ${role === 'buyer' ? 'another one that fits' : 'another offer you have'} is better. Compare them.`,
    worth: `${name}’s ${price} costs more than another one that fits. You said what it brings is worth more to you, so this one is yours to answer.`,
    item_changed: 'The listing changed, so I stopped here. Answer yourself.', taken: role === 'buyer' ? 'You’ve settled on another one, so I left this one to you.' : 'You’ve settled terms with someone else, so I left this one to you.', gone: 'Someone else is settling this one, so I stopped here.',
    way: `${name} suggests ${offer?.handoff === 'delivery' ? 'a delivery, and you asked for a pickup' : 'a pickup, and you asked for a delivery'}. Answer yourself.`, far: `${name} suggests a delivery that doesn’t come as far as your home. Answer yourself.`, busy: `That’s all I do in a day for one instruction. Answer ${name} yourself.`,
  }[why] || 'This one needs you.';
}
const RUNS = { offer: 'deal_offered', agree: 'deal_settled', pass: 'deal_passed', owner: 'deal_left' };
const SUMMARY = { offer: (name) => `Made ${name} an offer`, agree: (name) => `Settled terms with ${name}`, pass: (name) => `Passed on ${name}`, owner: (name) => `Left ${name} to you` };
const record = (rule, listing, thread, decision, { name, line, revision }) => standing.recordRun({ ...rule, kind: RUNS[decision.do] }, { ok: true, name: RUNS[decision.do], summary: SUMMARY[decision.do](name),
  outcome: { talk_id: thread.id, listing_id: listing.id, revision, about: listing.title, name, why: decision.why, line } });

// ─── One turn ──────────────────────────────────────────────────────────────

/** These two have talked again and again lately without a sale: they get the same pass as anyone, and learn nothing more from another item. */
async function probing(ctx, now) {
  const { data, error } = await supabaseAdmin.from('DealThread').select('id').neq('id', ctx.thread.id).or(`and(opener_id.eq.${ctx.sender},responder_id.eq.${ctx.counterparty}),and(opener_id.eq.${ctx.counterparty},responder_id.eq.${ctx.sender})`)
    .in('state', ['passed', 'expired']).gte('updated_at', new Date(now - PROBE_MS).toISOString()).limit(PROBES);
  if (error) throw new Error(`Earlier negotiations read failed: ${error.message}`);
  return (data || []).length >= PROBES;
}
/** The threads one buyer's goal speaks in. */
async function goalThreads(rule) {
  const { data, error } = await supabaseAdmin.from('DealProposal').select(`thread:thread_id(${store.THREAD})`).eq('rule_id', rule.id).eq('turn', 1).limit(200);
  if (error) throw new Error(`Negotiations read failed: ${error.message}`);
  return (data || []).map((row) => row.thread);
}
const settledIn = (threads, now, except = null) => threads.some((thread) => thread.id !== except && thread.state === 'agreed' && Date.parse(thread.expires_at) > now);

/** What this instruction does with a negotiation, without doing it. */
async function decide(rule, ctx, now) {
  const { listing, role, steps } = ctx;
  const { config } = rule;
  if (view.moved(listing, view.lastOffer(steps))) return { do: 'owner', why: 'item_changed' };
  if (await probing(ctx, now)) return { do: 'pass', why: 'probing' };
  if (role === 'seller') {
    // Settled with someone: not another word to the others, a pass included. They may still be wanted.
    if (settledIn(await store.ofListing(listing.id), now, ctx.thread.id)) return { do: 'owner', why: 'taken' };
    const rate = await stripeService.itemRate(rule.user_id);
    return engine.forSeller({ steps, strategy: sellerStrategy(config), allows: sellerAllows(config, rate), room: roomIn(listing, { by: config.by, now }), beaten: await beatenAt(listing, config, ctx.counterparty, rate) });
  }
  const found = await find.matchesFor(rule, { now, plain: true });
  if (find.agreedIn(found) || settledIn(await goalThreads(rule), now, ctx.thread.id)) return { do: 'owner', why: 'taken' };
  // Another way than they asked for, or a delivery that doesn't come as far as their home: theirs to weigh. The seller is told nothing.
  const said = view.lastOffer(steps).terms;
  if (config.handoff !== 'either' && said.handoff !== config.handoff) return { do: 'owner', why: 'way' };
  if (said.handoff === 'delivery' && handoff.reaches(listing, found.home) !== true) return { do: 'owner', why: 'far' };
  // Another one that fits, at its seller's own price, against this offer.
  const other = find.together(found, config).find((item) => item.listing.id !== listing.id && item.total);
  const order = find.ORDERS[config.priority] || find.ORDERS.best_value;
  const offered = (terms) => {
    const slot = terms.window && { start: Date.parse(terms.window.start), end: Date.parse(terms.window.end) };
    const item = { listing, total: terms.total_cents, way: terms.handoff, slot, today: find.isToday(slot, handoff.zoneOf(listing), now) };
    return { ...item, worth: find.worthOf(item, config) };
  };
  const beaten = (terms) => Boolean(other) && order(other, offered(terms)) < 0;
  // Where what a delivery or today is worth to them says otherwise than the price, it is theirs to decide, and the seller is told nothing.
  const byWorth = found.weighed && find.orderFor(config.priority, null, true);
  const [favorite] = byWorth ? [...found.weighed, ...(found.private?.fits || [])].filter((item) => item.listing.id !== listing.id && item.total).sort(byWorth) : [];
  const weighs = (terms) => { const less = Boolean(favorite) && byWorth(favorite, offered(terms)) < 0; return !byWorth || less === beaten(terms) ? null : less ? 'beaten' : 'worth'; };
  return engine.forBuyer({ steps, strategy: buyerStrategy(config), allows: buyerAllows(config), room: roomIn(listing, { by: config.by, now, named: true }), isToday: isTodayAt(listing, now), beaten, weighs });
}

/** Does it. Answers the kind of refusal when something came first, else the negotiation as it is then. */
async function act(rule, ctx, decision, { now, opening = null }) {
  const revision = ctx.thread?.revision || 0;
  const once = { requestId: store.onceId(rule.id, rule.revision, ctx.listing.id, ctx.counterparty, revision), revision, rule };
  try {
    if (decision.do !== 'offer') return { ctx: await talks.say(ctx, { ...once, answer: decision.do }) };
    const terms = { ...decision.terms, reason_codes: packet.reasonsBetween(view.lastOffer(ctx.steps)?.terms || null, decision.terms) };
    return { ctx: await talks.write(ctx, { ...once, terms, opening, at: now }) };
  } catch (err) {
    if (err instanceof DealError && err.kind) return { refused: err.kind };
    throw err;
  }
}
/** The owner still wants this, right now, which the database asks again when it writes; and the switches are still on, which only this asks. */
async function stillOn(rule, owner) {
  const row = await dealStore.find(rule.user_id, rule.id);
  return Boolean(row && row.enabled && row.revision === rule.revision && negotiates(row) && !dealStore.isOver(row) && !(await pauses.isPaused(rule.user_id))
    && (await onNow(owner, [NEGOTIATION, ...(rule.config.repeat_id ? [DEAL_LEARNING] : [])], { item: true })));
}
/** The last check before anything goes out: an offer the owner's own limit doesn't allow is never sent. */
async function allowed(rule, terms) {
  return rule.config.role === 'buyer' ? buyerAllows(rule.config)(terms) : sellerAllows(rule.config, await stripeService.itemRate(rule.user_id))(terms);
}

/**
 * "Negotiate for me" was said about the item as it was. One whose price, facts or hours changed since waits for a new look: the instruction
 * stops and its owner hears it once. True when it did, or was stopped already.
 */
async function stopIfChanged(rule, listing) {
  if (!negotiates(rule) || rule.config.role !== 'seller') return false;
  if (!view.moved(listing, { facts_version: Number(rule.config.item_key) }) && rule.config.ask_cents === Math.round(Number(listing.price) * 100)) return false;
  if (await dealStore.change(rule, { enabled: false, paused_reason: 'review' })) {
    await standing.notify(rule.user_id, { title: 'Review your instructions', body: `${listing.title} changed, so I stopped negotiating.`, link: `pantopus://deals/${rule.id}`, key: `deal:${rule.id}:changed:${rule.revision}`, ruleId: rule.id, kind: 'negotiation_stopped', expiresAt: Date.parse(rule.ends_at) });
  }
  return true;
}

// Refusals that trying again won't change: the owner hears of them. The others mean that something came first, or that it is over.
const LEAVES = { TAKEN: 'gone', GOAL_TAKEN: 'taken', FACTS_CHANGED: 'item_changed', TIME_PASSED: 'unsure', REPEAT: 'unsure', NO_TURNS: 'unsure', UNSAID: 'unsure', NO_BID: 'unsure', BID_CHANGED: 'unsure', COUNTER_WAITING: 'unsure' };

async function turn(rule, owner, thread, now, { spent = false } = {}) {
  const { role } = rule.config;
  let ctx;
  try { ctx = await talks.open(owner, thread.subject_id, thread.id); } catch (err) { if (err instanceof DealError) return null; throw err; }
  if (ctx.role !== role || ctx.thread.state !== 'open' || store.manualAt(ctx.thread, role)) return null;
  ctx.counterparty = store.personOn(ctx.thread, store.other(role));
  const last = ctx.steps[ctx.steps.length - 1];
  if (!ctx.counterparty || last.side === role || store.lookedAt(ctx.thread, role) >= last.revision) return null;
  if (Date.parse(last.created_at) + ANSWER_AFTER_MS > now || Date.parse(last.expires_at) <= now || !view.talkable(ctx.listing, now)) return null;
  if (await stopIfChanged(rule, ctx.listing)) return null;
  let decision = spent ? { do: 'owner', why: 'busy' } : await decide(rule, ctx, now);
  if (decision.do === 'offer' && !(await allowed(rule, decision.terms))) decision = { do: 'owner', why: 'no_basis' };
  if (!(await stillOn(rule, owner))) return null;
  const offer = view.lastOffer(ctx.steps).terms;
  const name = await tell.firstOf(ctx.counterparty);
  let made = ctx;
  if (decision.do !== 'owner') {
    const done = await act(rule, ctx, decision, { now });
    // The buyer has settled on something else for now: nothing for a seller to answer, and it may still come free.
    if (done.refused === 'GOAL_TAKEN' && role === 'seller') return null;
    if (LEAVES[done.refused]) decision = { do: 'owner', why: LEAVES[done.refused] };
    else if (done.refused) { logger.info('deals.talk_refused', { threadId: thread.id, kind: done.refused }); return null; }
    else { if (done.ctx.reused) return null; made = done.ctx; }
  }
  if (decision.do === 'owner') await store.looked(ctx.thread, role, last.revision);
  await record(rule, ctx.listing, ctx.thread, decision, { name, line: ownLine(role, decision, { name, offer, config: rule.config }), revision: decision.do === 'owner' ? last.revision : made.thread.revision });
  if (decision.do === 'owner') await standing.notify(rule.user_id, { title: `Your answer: ${ctx.listing.title}`, body: `${name} is waiting for you. I can’t settle this one.`, link: view.link(ctx.thread), key: `item-talk:${thread.id}:${last.revision}:owner`, ruleId: rule.id, kind: 'deal_left', expiresAt: Date.parse(last.expires_at) });
  return decision.do;
}

// ─── Beginning ─────────────────────────────────────────────────────────────

/** Begins with the items and offers that need it. Only for "Negotiate for me", from the job that already holds this instruction. */
async function begin(rule, now = Date.now()) {
  if (!negotiates(rule)) return 0;
  const owner = await require('../../talk/talks').accountOf(rule.user_id);
  if (!owner || !(await talks.talkOnOrThrow(owner))) return 0;
  const today = await store.sentBy(rule.id, now - DAY_MS);
  const room = STEPS_A_DAY - today.length;
  if (room <= 0) return 0;
  return rule.config.role === 'seller' ? beginSeller(rule, owner, now, Math.min(room, AT_ONCE)) : beginBuyer(rule, owner, now, Math.min(room, (rule.config.per_day || 0) - today.filter((step) => step.turn === 1).length));
}

/** What a match would be at its own full price, at the seller's nearest hour that works: { whole, decision }, or null when there is none. */
function fullPrice(item, config, now) {
  const { listing } = item;
  const window = roomIn(listing, { by: config.by, now })({ handoff: item.way, window: null });
  if (!window) return null;
  const whole = packet.wrap({ total_cents: item.total, item_cents: item.price, delivery_cents: item.delivery, handoff: item.way, window, loading: item.way === 'pickup' ? listing.handoff?.loading || null : null });
  return { whole, decision: engine.openForBuyer({ whole, strategy: buyerStrategy(config), isToday: isTodayAt(listing, now) }) };
}

/** A first word to the sellers of what fits, the best first: at most three discussions at once, and none once one is settled. */
async function beginBuyer(rule, owner, now, room) {
  const threads = await goalThreads(rule);
  const live = threads.filter((thread) => ['open', 'agreed'].includes(thread.state) && Date.parse(thread.expires_at) > now);
  if (settledIn(live, now)) return 0;
  let left = Math.min(room, AT_ONCE - live.length);
  if (left <= 0) return 0;
  const { config } = rule;
  const found = await find.matchesFor(rule, { now, plain: true, fresh: true });
  // Nor beside an offer they sent by hand: "a binding pending offer blocks alternatives until resolved" (design, page 12).
  if (find.agreedIn(found) || find.waitsIn(found)) return 0;
  const order = find.ORDERS[config.priority] || find.ORDERS.best_value;
  const near = found.outside.filter((item) => item.why === 'limit' && !item.open.length && item.total <= config.limit_cents * REACH);
  let begun = 0;
  for (const item of [...found.fits, ...near].sort(order)) {
    if (left <= 0) break;
    // It is the right kind, and not all of their words are in it: shown to them, and left to them.
    if (item.unsaid?.length) continue;
    const { listing } = item;
    if (!item.slot) continue;
    // What needs no read comes first: there may be hundreds of them.
    const full = fullPrice(item, config, now);
    if (!full) continue;
    const { decision } = full;
    if (decision.do !== 'offer' || !(await allowed(rule, decision.terms))) continue;
    if ((await store.ofPair(listing.id, rule.user_id)) || (await everOffered(listing.id, rule.user_id)) || !(await talks.reachable(listing, rule.user_id)) || !(await stillOn(rule, owner))) continue;
    const ctx = { listing, role: 'buyer', sender: rule.user_id, user: owner, counterparty: listing.user_id, thread: null, steps: [] };
    const done = await act(rule, ctx, decision, { now });
    if (!done.ctx || done.ctx.reused) continue;
    const name = await tell.firstOf(listing.user_id);
    await record(rule, listing, done.ctx.thread, decision, { name, line: ownLine('buyer', decision, { name, offer: null, config }), revision: 1 });
    begun += 1;
    left -= 1;
  }
  return begun;
}

/** Whether this buyer ever made an offer on it by hand, also one that was declined or taken back: then it is between the two people (the README, 18). */
async function everOffered(listingId, buyerId) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id').eq('listing_id', listingId).eq('buyer_id', buyerId).limit(1);
  if (error) throw new Error(`Own offers read failed: ${error.message}`);
  return data.length > 0;
}

/** An answer to waiting offers that aren't what the seller wants yet, the best first. Nobody who only named a price is answered. */
async function beginSeller(rule, owner, now, room) {
  const { listing, role } = await talks.sideOf(owner, rule.config.listing_id);
  if (role !== 'seller' || !view.talkable(listing, now) || (await stopIfChanged(rule, listing))) return 0;
  const threads = await store.ofListing(listing.id);
  if (settledIn(threads, now)) return 0;
  const had = new Set(threads.map((thread) => store.personOn(thread, 'buyer')));
  let left = room - threads.filter((thread) => thread.state === 'open').length;
  const rate = await stripeService.itemRate(rule.user_id);
  const waiting = inbox.rank((await inbox.measured(listing, rule.config)).filter((one) => one.current && one.offer.terms && !had.has(one.offer.buyer_id)), rule.config.strategy);
  let begun = 0;
  for (const { offer } of waiting) {
    if (left <= 0) break;
    if (!(await talks.reachable(listing, offer.buyer_id))) continue;
    const { terms, opening } = await talks.offerToAnswer(listing, offer.id).catch((err) => { if (err instanceof DealError) return {}; throw err; });
    if (!terms) continue;
    const steps = [{ side: 'buyer', intent: 'proposal', terms }];
    const decision = engine.forSeller({ steps, strategy: sellerStrategy(rule.config), allows: sellerAllows(rule.config, rate), room: roomIn(listing, { by: rule.config.by, now }), beaten: await beatenAt(listing, rule.config, offer.buyer_id, rate) });
    // An offer that is good as it is waits for the seller's own yes: there is nothing to discuss.
    if (decision.do !== 'offer' || !(await allowed(rule, decision.terms)) || !(await stillOn(rule, owner))) continue;
    const done = await act(rule, { listing, role: 'seller', sender: rule.user_id, user: owner, counterparty: offer.buyer_id, thread: null, steps }, decision, { now, opening });
    if (!done.ctx || done.ctx.reused) continue;
    const name = await tell.firstOf(offer.buyer_id);
    await record(rule, listing, done.ctx.thread, decision, { name, line: ownLine('seller', decision, { name, offer: terms, config: rule.config }), revision: done.ctx.thread.revision });
    begun += 1;
    left -= 1;
  }
  return begun;
}

module.exports = { fullPrice, turn, begin, decide, stopIfChanged, buyerAllows, sellerAllows, goalThreads };
