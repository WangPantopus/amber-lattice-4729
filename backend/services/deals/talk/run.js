'use strict';

/**
 * Pantopus speaking for one person in a negotiation, inside the instruction they reviewed (docs/product/deal-agent/05-negotiation-contract.md,
 * section 9). It works for one side at a time, from that side's own instruction, the offers both can see and that side's own facts.
 * engine.js decides, guard.js says yes or no to the limit, and talks.js writes the step the way a person's tap is written. The
 * database asks once more, under its locks, that the instruction still runs: a pause, a block or a take-over in between wins.
 *
 * Every answer comes the same time after the offer, whatever it is. It never sends a bid, takes one, pays or writes a word of its own.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const taskFee = require('../../taskFee');
const gigBidList = require('../../gigBidList');
const pauses = require('../../ai/pauses');
const standing = require('../../ai/rules');
const { DEAL_LEARNING, DealError, dealsOnOrThrow, itemDealsOnOrThrow, learningOnOrThrow, onNow } = require('../switches');
const dealStore = require('../store');
const compare = require('../compare');
const scope = require('../scope');
const places = require('../places');
const takeHome = require('../takeHome');
const work = require('../work');
const { providerBusyIntervals } = require('../../scheduling/availabilityService');
const words = require('../words');
const packet = require('./packet');
const guard = require('./guard');
const engine = require('./engine');
const store = require('./store');
const talks = require('./talks');
const view = require('./view');
const tell = require('./tell');
// Negotiations about items (docs/product/deal-agent/07-items-contract.md, section 9) are answered in the same run, by their own rules.
const items = () => ({ run: require('../items/talk/run'), talks: require('../items/talk/talks'), tell: require('../items/talk/tell'), store: require('../items/talk/store'), read: require('../items/listing').read });
const aboutItem = (thread) => thread.subject_kind === 'listing';
const ITEM_ROLES = ['buyer', 'seller'];

const { quietFor } = require('../learn/clock');
const ANSWER_AFTER_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const AT_ONCE = 5;
// A day's steps for one instruction, and how often someone may come back without settling before they get a neutral pass at once.
const STEPS_A_DAY = 20;
const PROBES = 3;
// Pantopus suggests no start sooner than this: the offer has to be read, answered, sent as a bid and booked first.
const LEAD_MS = 3 * 60 * 60 * 1000;
const HALF_HOUR_MS = 30 * 60 * 1000;
const PROBE_MS = 7 * DAY_MS;
const RUN_MS = 90 * 1000;
const PAGE = 100;
const SWEEP_MS = 10 * 60 * 1000;
const negotiates = (row) => row.config.level === 'negotiate';

// ─── One side's own facts ──────────────────────────────────────────────────

/** What the engine may know of a poster's instruction: everything but the limit. */
function posterStrategy(gig, config, target = config.target_cents) {
  return { must: compare.mustKeys(gig, config), target_cents: target || null, last_cents: config.last_cents || null, priority: config.priority, trades: config.trades || [], questions: config.questions || [] };
}
const helperStrategy = (config) => ({ covers: config.covers || [], target_cents_per_hour: config.target_cents_per_hour || null, last_cents_per_hour: config.last_cents_per_hour || null });

/** Whether another waiting bid of the poster's is better than an offer, by their own priority. `out`: who can't be taken any more, and beats nobody. */
function beatenBy(gig, bids, config, helperId, now, out) {
  const { bid: best } = compare.pick(gig, bids.filter((bid) => bid.user_id !== helperId), config, { now, out });
  const order = compare.orderOf(gig, config);
  return (offer) => Boolean(best) && order(best, { id: 'offer', created_at: new Date(now).toISOString(), ...packet.asBid(offer) }) < 0;
}

/** The helper's own numbers and time for one task. What Pantopus already holds for them elsewhere counts as booked. */
async function helperFacts(rule, gig, now, proposal = null) {
  const { config } = rule;
  const minutes = Number(gig.estimated_duration) > 0 ? Math.round(Number(gig.estimated_duration) * 60) : null;
  const bufferMs = require('../learn/weekend').gapMs(config);
  // An instruction can end before a dated job. Cover both the search and the
  // actual counteroffer, which can start later than a fixed task's estimate.
  const span = work.spanOf(gig, proposal?.duration_minutes || minutes, config, now);
  const start = Date.parse(proposal?.window?.start || '');
  const end = Date.parse(proposal?.window?.end || '');
  const firstRead = Number.isFinite(start) ? Math.min(span.opens, start) : span.opens;
  const lastRead = Number.isFinite(end) ? Math.max(span.closes, end) : span.closes;
  const [home, booked, rate, held, busy] = await Promise.all([
    places.homeOf(rule.user_id), places.bookedOf(rule.user_id, { except: gig.id }), taskFee.rateFor({ posterId: gig.user_id, helperId: rule.user_id, gigId: gig.id }),
    places.heldSlots(rule.user_id, { except: gig.id, now }),
    firstRead < lastRead ? providerBusyIntervals(rule.user_id, firstRead - bufferMs, lastRead + bufferMs) : [],
  ]);
  const taken = held.map((row) => {
    const [from, to] = row.during.replace(/[[\]()"]/g, '').split(',').map((text) => Date.parse(text.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')));
    // What Pantopus holds has the time between jobs in it already.
    return { from, to: row.by_hand ? to : to - (config.buffer_minutes || 0) * 60000 };
  }).filter((item) => item.from < item.to);
  const straight = places.milesBetween(home, places.shownPoint(gig));
  const trip = { minutes: config.trip_minutes || 0, miles: straight == null ? 0 : Math.ceil(straight * 4) / 2, cents_per_mile: config.cents_per_mile || 0, other_minutes: config.other_minutes || 0 };
  const paidOut = new Map(scope.extrasFor(gig.category).map((item) => [item.key, item.cost]));
  const costsOf = (offer) => offer.extras.filter((item) => paidOut.get(item.key)).reduce((sum, item) => sum + item.amount_cents, 0);
  const facts = { trip, rate, costsOf, workMinutes: minutes };
  const zone = places.gigZone(gig, config.zone);
  const opens = Date.parse(gig.time_window_start || gig.scheduled_start || '');
  const closes = Date.parse(gig.time_window_end || '');
  const occupied = [...booked, ...taken, ...busy];
  const find = (from, to, length) => from >= firstRead && to <= lastRead
    ? work.firstRoom({ opens: from, closes: to, minutes: length, windows: config.windows, booked: occupied, bufferMs, zone: config.zone, now }) : null;
  const free = (window) => {
    const [from, to] = [Date.parse(window.start), Date.parse(window.end)];
    return to > from && find(from, to, (to - from) / 60000) === from;
  };
  const room = (window, length) => {
    const need = length || minutes;
    if (window && free(window)) return window;
    if (!need) return null;
    // On the half hour, and late enough to be settled first; a task with a fixed start is that start or nothing.
    const soonest = Math.ceil((now + LEAD_MS) / HALF_HOUR_MS) * HALF_HOUR_MS;
    if (Number.isFinite(opens) && !Number.isFinite(closes) && opens < soonest) return null;
    const first = Number.isFinite(opens) ? Math.max(opens, soonest) : soonest;
    const last = Number.isFinite(closes) ? closes : Number.isFinite(opens) ? opens + need * 60000 : Math.min(Date.parse(config.until), Date.parse(gig.deadline || '') || Infinity);
    const at = find(first, last, need);
    return at == null ? null : { start: new Date(at).toISOString(), end: new Date(at + need * 60000).toISOString(), zone };
  };
  const withinBudget = guard.forHelper(config, facts);
  return {
    allows: (terms) => Boolean(terms.window && free(terms.window)) && withinBudget(terms), room,
    pays: (offer, perHour) => { const found = guard.helperSums(offer, facts); return found.net > 0 && takeHome.reaches(found, perHour); },
    priceFor: (offer, perHour) => takeHome.leastFor(perHour, { workMinutes: offer.duration_minutes || minutes, trip, rate, costCents: costsOf(offer) }),
  };
}

// ─── What its owner reads ──────────────────────────────────────────────────

const nounsOf = (gig, keys) => words.listed(scope.asked(gig).filter((item) => keys.includes(item.key)).map((item) => (item.kind === 'supply' ? item.bring : item.noun)));

/** "haul-away is", "a rake and bags are", "everything is" */
function unsaidOf(gig, offer) {
  const keys = (offer?.answers || []).filter((item) => item.answer === 'unsure').map((item) => item.key);
  return keys.length ? `${nounsOf(gig, keys)} ${scope.isAre(scope.asked(gig).filter((item) => keys.includes(item.key)))}` : 'everything is';
}

/** Why it did what it did, in a sentence for its owner alone. */
function ownLine(role, gig, decision, { name, offer, config }) {
  const price = offer && words.dollars(offer.total_cents);
  const next = decision.terms && words.dollars(decision.terms.total_cents);
  const { do: what, why } = decision;
  if (what === 'ask') return `I asked ${name}: ${packet.questionLine(gig, decision.about, offer)}`;
  if (what === 'offer') {
    if (role === 'helper') return why === 'open' ? `I suggested ${next} to ${name}, your first offer by the hour.` : why === 'time' ? `I suggested another time to ${name}, at ${next}.` : why === 'last_offer' ? `I offered ${name} ${next}, your last offer.` : `I asked ${name} for ${next}, your first offer by the hour.`;
    return why === 'last_offer' ? `I offered ${name} ${next}, your last offer.` : `I offered ${name} ${next}, your first offer${why === 'missing' ? ', with everything you marked as a must' : ''}.`;
  }
  if (what === 'agree') return `I settled terms with ${name} at ${price}. Nothing is booked.`;
  if (what === 'pass') {
    return {
      limit: role === 'poster' ? `I passed on ${name}’s ${price}. ${config.limit_cents ? `It’s over your ${words.dollars(config.limit_cents)} limit.` : 'It’s more than you said you’d offer.'}` : `I passed on ${name}’s ${price}. After travel it’s under your ${words.dollars(guard.leastOf(config))} an hour.`,
      missing: `I passed on ${name}’s ${price}. It still leaves out ${nounsOf(gig, engine.posterGaps(offer, posterStrategy(gig, config)).missing) || 'something you marked as a must'}.`,
      beaten: `I passed on ${name}’s ${price}. Another bid you have is better.`, time: role === 'poster' ? `I passed on ${name}’s offer. They aren’t free then any more.` : `I passed on ${name}’s offer. You aren’t free then.`,
      probing: `I passed. You and ${name} have discussed several tasks lately without settling.`, not_eligible: `I passed. ${name} can’t take this task.`,
    }[why];
  }
  return {
    question: `${name} asked something only you can answer.`, no_basis: role === 'poster' ? `${name} asks ${price}. Choose a first offer, or answer yourself.` : `${name} offers ${price}. Choose a first offer, or answer yourself.`,
    unsaid: `${name} hasn’t said if ${unsaidOf(gig, offer)} included. Answer yourself.`,
    no_time: `${name}’s offer has no time, so I can’t keep one free for you. Answer yourself.`, busy: `That’s all I do in a day for one instruction. Answer ${name} yourself.`,
    unsure_scope: `${name} asks for something you haven’t said you do. Answer yourself.`, beaten: `${name}’s ${price} fits, but another bid you have is better. Compare them.`,
    task_changed: 'The task changed, so I stopped here. Answer yourself.', taken: role === 'poster' ? 'You’ve settled terms with someone else, so I left this one to you.' : 'Someone else settled this one first.', hours: `That time isn’t free any more. Answer ${name} yourself.`, not_eligible: 'You can’t take this task right now. Open it to see why.',
  }[why] || 'This one needs you.';
}

const RUNS = { offer: 'deal_offered', ask: 'deal_questioned', agree: 'deal_settled', pass: 'deal_passed', owner: 'deal_left' };
const SUMMARY = { offer: (name) => `Made ${name} an offer`, ask: (name) => `Asked ${name} a question`, agree: (name) => `Settled terms with ${name}`, pass: (name) => `Passed on ${name}`, owner: (name) => `Left ${name} to you` };

/** Kept in the instruction's own history, where only its owner reads it. The line can name their limit; nothing else does. */
async function record(rule, gig, thread, decision, { name, line, revision }) {
  await standing.recordRun({ ...rule, kind: RUNS[decision.do] }, { ok: true, name: RUNS[decision.do], summary: SUMMARY[decision.do](name),
    outcome: { talk_id: thread.id, gig_id: gig.id, revision, about: gig.title, name, why: decision.why, line } });
}

// ─── One turn ──────────────────────────────────────────────────────────────

/**
 * Someone these two have talked with again and again lately without a booking, whoever ended it: they get the same pass as anyone, and
 * learn nothing more from another task. What went on with a bid, or to someone else, isn't counted.
 */
async function probing(ctx, now) {
  const { data, error } = await supabaseAdmin.from('DealThread').select('id').neq('id', ctx.thread.id).or(`and(opener_id.eq.${ctx.sender},responder_id.eq.${ctx.counterparty}),and(opener_id.eq.${ctx.counterparty},responder_id.eq.${ctx.sender})`)
    .in('state', ['passed', 'expired']).gte('updated_at', new Date(now - PROBE_MS).toISOString()).limit(PROBES);
  if (error) throw new Error(`Earlier negotiations read failed: ${error.message}`);
  return (data || []).length >= PROBES;
}

/** What this instruction does with a negotiation, without doing it. */
async function decide(rule, ctx, now) {
  const { gig, role, steps } = ctx;
  const { config } = rule;
  const table = view.lastOffer(steps);
  if (table.facts_version != null && table.facts_version !== (gig.scope_version ?? 1)) return { do: 'owner', why: 'task_changed' };
  const helperId = role === 'poster' ? ctx.counterparty : ctx.sender;
  const refused = await talks.helperRefusal(gig, helperId);
  if (refused?.status === 503) throw refused;
  if (refused) return role === 'poster' ? { do: 'pass', why: 'not_eligible' } : { do: 'owner', why: 'not_eligible' };
  if (await probing(ctx, now)) return { do: 'pass', why: 'probing' };
  if (role === 'poster') {
    // Settled with someone: not another word to the others, a pass included. They may still be wanted.
    if ((await store.ofGig(gig.id)).some((thread) => thread.id !== ctx.thread.id && thread.state === 'agreed' && Date.parse(thread.expires_at) > now)) return { do: 'owner', why: 'taken' };
    const bids = compare.shown(await gigBidList.load(gig, { whole: true }));
    return engine.forPoster({ gig, steps, strategy: posterStrategy(gig, config), allows: guard.forPoster(config, { feeCents: compare.POSTER_FEE_CENTS }), beaten: beatenBy(gig, bids, config, helperId, now, await compare.unavailable(gig, bids)) });
  }
  return engine.forHelper({ steps, strategy: helperStrategy(config), ...(await helperFacts(rule, gig, now, table.terms)) });
}

/** Does it. Answers the kind of refusal when something came first, else null. */
async function act(rule, ctx, decision, { now, opening = null }) {
  const revision = ctx.thread?.revision || 0;
  const once = { requestId: store.onceId(rule.id, rule.revision, ctx.gig.id, ctx.counterparty, revision), revision, rule };
  try {
    if (decision.do === 'agree' || decision.do === 'pass') return { ctx: await talks.say(ctx, { ...once, answer: decision.do }) };
    if (decision.do === 'ask') return { ctx: await talks.write(ctx, { ...once, intent: 'question', terms: { schema: 1, ask: decision.about }, opening, at: now }) };
    const terms = { ...decision.terms, reason_codes: packet.reasonsBetween(view.lastOffer(ctx.steps)?.terms || null, decision.terms) };
    return { ctx: await talks.write(ctx, { ...once, intent: 'proposal', terms, opening, at: now }) };
  } catch (err) {
    if (err instanceof DealError && err.kind) return { refused: err.kind };
    throw err;
  }
}

/** The owner still wants this, right now, which the database asks again when it writes; and the switches are still on, which only this asks. */
async function stillOn(rule, owner) {
  const row = await dealStore.find(rule.user_id, rule.id);
  return row && row.enabled && row.revision === rule.revision && negotiates(row) && !dealStore.isOver(row) && !(await pauses.isPaused(rule.user_id))
    && (await onNow(owner, [talks.NEGOTIATION, ...(rule.config.repeat_id ? [DEAL_LEARNING] : [])])) ? row : null;
}

// Refusals that trying again won't change: the owner hears of them. The others mean that something came first, or that it is over.
const LEAVES = { TAKEN: 'taken', UNSAID: 'unsaid', FACTS_CHANGED: 'task_changed', TIME_PASSED: 'no_time', REPEAT: 'unsure', NO_TURNS: 'unsure', ASKED_ALREADY: 'unsaid', NO_BID: 'unsure', BID_CHANGED: 'unsure' };

async function turn(rule, owner, thread, now, { spent = false } = {}) {
  const role = rule.config.role === 'poster' ? 'poster' : 'helper';
  let ctx;
  try { ctx = await talks.open(owner, thread.subject_id, thread.id); } catch (err) { if (err instanceof DealError) return null; throw err; }
  if (ctx.role !== role || ctx.thread.state !== 'open' || store.manualAt(ctx.thread, role)) return null;
  ctx.counterparty = store.personOn(ctx.thread, view.other(role));
  const last = ctx.steps[ctx.steps.length - 1];
  if (!ctx.counterparty || last.side === role || store.lookedAt(ctx.thread, role) >= last.revision) return null;
  if (Date.parse(last.created_at) + ANSWER_AFTER_MS > now || Date.parse(last.expires_at) <= now) return null;
  if (role === 'poster' && (await stopIfChanged(rule, ctx.gig))) return null;
  // Reserved by hand for two hours at most (reserve.js): nobody else hears anything meanwhile.
  if (role === 'poster' && (await require('../reserve').liveOf(ctx.gig.id, now))) return null;
  let decision = spent ? { do: 'owner', why: 'busy' } : await decide(rule, ctx, now);
  const offer = view.lastOffer(ctx.steps).terms;
  const name = await tell.firstOf(ctx.counterparty);
  // The last check before anything goes out: an offer the owner's own limit doesn't allow, or whose time doesn't fit the task, is never sent.
  if (decision.do === 'offer' && (!(await allowed(rule, ctx.gig, decision.terms, now)) || !fitsTask(ctx.gig, decision.terms))) decision = { do: 'owner', why: 'no_basis' };
  if (role === 'helper' && decision.do === 'agree' && !(await allowed(rule, ctx.gig, offer, now))) decision = { do: 'owner', why: 'hours' };
  if (!(await stillOn(rule, owner))) return null;
  let made = ctx;
  if (decision.do !== 'owner') {
    const done = await act(rule, ctx, decision, { now });
    if (done.refused === 'HOURS_TAKEN') decision = role === 'helper' ? { do: 'owner', why: 'hours' } : { do: 'pass', why: 'time' };
    else if (LEAVES[done.refused]) decision = { do: 'owner', why: LEAVES[done.refused] };
    else if (done.refused) { logger.info('deals.talk_refused', { threadId: thread.id, kind: done.refused }); return null; }
    if (done.refused && decision.do === 'pass') { if (!(await stillOn(rule, owner))) return null; const again = await act(rule, ctx, decision, { now }); if (again.refused) return null; made = again.ctx; } else if (done.ctx) made = done.ctx;
    if (done.ctx?.reused) return null;
  }
  const line = ownLine(role, ctx.gig, decision, { name, offer, config: rule.config });
  if (decision.do === 'owner') await store.looked(ctx.thread, role, last.revision);
  await record(rule, ctx.gig, ctx.thread, decision, { name, line, revision: decision.do === 'owner' ? last.revision : made.thread.revision });
  if (decision.do === 'owner') {
    await standing.notify(rule.user_id, { title: `Your answer: ${ctx.gig.title}`, body: `${name} is waiting for you. I can’t settle this one.`, link: view.link(ctx.thread), key: `deal-talk:${thread.id}:${last.revision}:owner`, ruleId: rule.id, kind: 'deal_left', expiresAt: Date.parse(last.expires_at) });
  }
  return decision.do;
}
/** The time of an offer checked as anyone's is (scope.cleanTime): ahead, and inside the task's window. */
function fitsTask(gig, terms) {
  try { scope.cleanTime(gig, terms.window?.start, terms.window?.end); return true; } catch (err) { if (err instanceof DealError) return false; throw err; }
}
/**
 * "Negotiate for me" was said about the task as it was. One that asks for something else since, or is on another day, waits for a new look:
 * the instruction stops and its owner hears it once. True when it did, or was stopped already.
 */
async function stopIfChanged(rule, gig) {
  if (!negotiates(rule) || rule.config.role !== 'poster' || !compare.changedSince(rule.config, gig)) return false;
  if (await dealStore.change(rule, { enabled: false, paused_reason: 'review' })) {
    await standing.notify(rule.user_id, { title: 'Review your instructions', body: `${gig.title} changed, so I stopped negotiating.`, link: `pantopus://deals/${rule.id}`, key: `deal:${rule.id}:changed:${rule.revision}`, ruleId: rule.id, kind: 'negotiation_stopped', expiresAt: Date.parse(rule.ends_at) });
  }
  return true;
}
async function allowed(rule, gig, terms, now) {
  return rule.config.role === 'poster' ? guard.forPoster(rule.config, { feeCents: compare.POSTER_FEE_CENTS })(terms) : (await helperFacts(rule, gig, now, terms)).allows(terms);
}

// ─── Beginning ─────────────────────────────────────────────────────────────

/** What it would answer each waiting bid with: [{ bid, terms, opening, decision }], the first five that need one, by the poster's own priority. Pure reading. */
async function openings(rule, gig, now, { target = rule.config.target_cents } = {}) {
  const { config } = rule;
  const bids = compare.shown(await gigBidList.load(gig, { whole: true }));
  const had = new Set((await store.ofGig(gig.id)).map((thread) => store.personOn(thread, 'helper')));
  const order = compare.orderOf(gig, config);
  // One its poster countered by hand is between the two of them, also after a yes or a no to it (the README, 18).
  const waiting = bids.filter((bid) => bid.status === 'pending' && !bid.countered_at && !had.has(bid.user_id) && !(Date.parse(bid.expires_at) <= now) && !scope.isOutdated(gig, bid));
  const [out, reach] = await Promise.all([compare.unavailable(gig, waiting), talks.reachable(gig, waiting.map((bid) => bid.user_id))]);
  // Five of those who can be answered and need it: nobody is kept waiting by someone who can't.
  return waiting.filter((bid) => reach.has(bid.user_id) && !out.has(bid.user_id)).sort(order).map((bid) => {
    const terms = packet.fromBid(gig, bid);
    const decision = engine.forPoster({
      gig, steps: [{ side: 'helper', intent: 'proposal', terms }], strategy: posterStrategy(gig, config, target), allows: guard.forPoster({ ...config, target_cents: target }, { feeCents: compare.POSTER_FEE_CENTS }), beaten: beatenBy(gig, bids, config, bid.user_id, now, out),
    });
    return { bid, terms, opening: { bid_id: bid.id, bid_updated_at: bid.updated_at, terms, digest: packet.digest(terms, bid.scope_version ?? 1) }, decision };
  }).filter(({ decision }) => ['ask', 'offer'].includes(decision.do)).slice(0, AT_ONCE);
}

/** Read-only, for someone who only lets Pantopus compare: what it would have sent, from their aim or the labeled typical price. */
async function wouldSend(rule, gig, now = Date.now()) {
  if (!view.talkable(gig)) return [];
  let target = rule.config.target_cents;
  let basis = 'your first offer';
  if (!target && Number(gig.estimated_duration) > 0) {
    const typical = await compare.typicalPrice(gig);
    target = typical ? typical.high_cents : null;
    basis = typical?.local ? 'the top of what neighbors paid for the work alone' : 'the top of our estimate for the work alone';
  }
  if (!target) return [];
  const allows = guard.forPoster({ ...rule.config, target_cents: target }, { feeCents: compare.POSTER_FEE_CENTS });
  const local = words.at(now, places.gigZone(gig));
  // An estimate is for the work alone: it is no reason to ask for more at no more money, or for all of this bid at less. The owner's own aim can be.
  const fair = ({ bid, terms, decision }) => {
    if (rule.config.target_cents) return true;
    const adds = decision.terms.answers.some((item) => item.answer === 'included' && terms.answers.find((one) => one.key === item.key)?.answer !== 'included');
    return adds ? decision.terms.total_cents > terms.total_cents : !compare.coversMore(gig, bid);
  };
  return (await openings(rule, gig, now, { target })).filter((item) => item.decision.do === 'ask' || (item.decision.do === 'offer' && allows(item.decision.terms) && fair(item))).map(({ bid, terms, decision }) => {
    const name = compare.firstName(bid);
    return {
      bid_id: bid.id, name, kind: decision.do === 'ask' ? 'question' : 'offer',
      line: decision.do === 'ask' ? `I’d ask ${name}: ${packet.questionLine(gig, decision.about, terms)}` : `I’d offer ${name} ${words.dollars(decision.terms.total_cents)}, ${basis}. ${packet.differences(gig, { ...terms, total_cents: decision.terms.total_cents }, decision.terms, { reader: 'poster', now: local }).map((text) => `${text}.`).join(' ')}`.trim(),
      about: decision.do === 'ask' ? decision.about.map((item) => item.key || item.kind) : null,
      form: decision.do === 'offer' ? view.formFor(gig, decision.terms, 'poster') : null,
    };
  });
}

/** Begins with the bids and jobs that need it. Only for "Negotiate for me", from the job that already holds this instruction. */
async function begin(rule, now = Date.now()) {
  if (!negotiates(rule)) return 0;
  const owner = await talks.accountOf(rule.user_id);
  if (!owner || !(await talks.talkOnOrThrow(owner))) return 0;
  const today = await store.sentBy(rule.id, now - DAY_MS);
  let room = STEPS_A_DAY - today.length;
  if (room <= 0) return 0;
  return rule.config.role === 'poster' ? beginPoster(rule, owner, now, room) : beginHelper(rule, owner, now, Math.min(room, (rule.config.per_day || 0) - today.filter((step) => step.turn === 1).length));
}

async function beginPoster(rule, owner, now, room) {
  const { gig, role, sender } = await talks.sideOf(owner, rule.config.gig_id);
  if (role !== 'poster' || !view.talkable(gig) || (await stopIfChanged(rule, gig)) || (await require('../reserve').liveOf(gig.id, now))) return 0;
  const live = (await store.ofGig(gig.id)).filter((thread) => ['open', 'agreed'].includes(thread.state));
  if (live.some((thread) => thread.state === 'agreed')) return 0;
  room = Math.min(room, AT_ONCE - live.length);
  let begun = 0;
  for (const { bid, terms, opening, decision } of await openings(rule, gig, now)) {
    if (begun >= room) break;
    if (decision.do === 'offer' && !(await allowed(rule, gig, decision.terms, now))) continue;
    if (!(await stillOn(rule, owner))) return begun;
    const ctx = { gig, role, sender, user: owner, counterparty: bid.user_id, thread: null, steps: [{ side: 'helper', intent: 'proposal', terms }] };
    const done = await act(rule, ctx, decision, { now, opening });
    if (!done.ctx || done.ctx.reused) continue;
    const name = compare.firstName(bid);
    await record(rule, gig, done.ctx.thread, decision, { name, line: ownLine('poster', gig, decision, { name, offer: terms, config: rule.config }), revision: done.ctx.thread.revision });
    begun += 1;
  }
  return begun;
}

/** Whether this helper ever bid on it by hand, also when it was taken back or passed over: then it is theirs to go on with. */
async function everBid(gigId, userId) {
  const { data, error } = await supabaseAdmin.from('GigBid').select('id').eq('gig_id', gigId).eq('user_id', userId).limit(1);
  if (error) throw new Error(`Own bids read failed: ${error.message}`);
  return data.length > 0;
}

async function beginHelper(rule, owner, now, room) {
  if (room <= 0 || rule.config.start_talks === false) return 0;
  const { fits } = await work.matchesFor(rule, { now, fresh: true });
  let begun = 0;
  for (const { gig: found } of fits) {
    if (begun >= room) break;
    if (!(await work.mayTake(rule.user_id, found))) continue;
    const { id } = found;
    const gig = await compare.readGig(id);
    if (!view.talkable(gig) || (await store.ofPair(id, rule.user_id)) || !(await talks.talkOnOrThrow(await talks.accountOf(gig.user_id)))) continue;
    if (await talks.helperRefusal(gig, rule.user_id) || await everBid(id, rule.user_id)) continue;
    const minutes = Number(gig.estimated_duration) > 0 ? Math.round(Number(gig.estimated_duration) * 60) : null;
    const whole = { schema: 1, currency: 'USD', total_cents: 100, duration_minutes: minutes, window: null, answers: scope.asked(gig).map((item) => ({ key: item.key, answer: 'included' })), extras: [], reason_codes: [] };
    const facts = await helperFacts(rule, gig, now);
    const decision = engine.openForHelper({ whole, strategy: helperStrategy(rule.config), ...facts });
    if (decision.do !== 'offer' || !facts.allows(decision.terms) || !fitsTask(gig, decision.terms) || !(await stillOn(rule, owner))) continue;
    const ctx = { gig, role: 'helper', sender: rule.user_id, user: { id: rule.user_id }, counterparty: gig.user_id, thread: null, steps: [] };
    const done = await act(rule, ctx, decision, { now });
    if (!done.ctx || done.ctx.reused) continue;
    const name = await tell.firstOf(gig.user_id);
    await record(rule, gig, done.ctx.thread, decision, { name, line: ownLine('helper', gig, decision, { name, offer: null, config: rule.config }), revision: 1 });
    begun += 1;
  }
  return begun;
}

// ─── The job ───────────────────────────────────────────────────────────────

/** The instructions that speak in these negotiations: [{ thread, rule }]. A poster's is for the task, a helper's made the first offer there. */
async function spokenFor(threads, now) {
  const first = await supabaseAdmin.from('DealProposal').select('thread_id, rule_id').in('thread_id', threads.map((thread) => thread.id)).eq('turn', 1).not('rule_id', 'is', null);
  if (first.error) throw new Error(`First offers read failed: ${first.error.message}`);
  const running = (where) => pauses.dueRows('user_id', (select) => where(supabaseAdmin.from('AgentRule').select(select(dealStore.FIELDS)).eq('kind', dealStore.KIND).eq('enabled', true)
    .eq('config->>level', 'negotiate').gt('ends_at', new Date(now).toISOString())));
  const began = [...new Set(first.data.map((row) => row.rule_id))];
  const about = (test) => [...new Set(threads.filter(test).map((thread) => thread.subject_id))];
  const [gigIds, listingIds] = [about((thread) => !aboutItem(thread)), about(aboutItem)];
  const [posters, helpers, sellers] = await Promise.all([
    gigIds.length ? running((query) => query.in('config->>gig_id', gigIds)) : { data: [] }, began.length ? running((query) => query.in('id', began)) : { data: [] }, listingIds.length ? running((query) => query.eq('config->>role', 'seller').in('config->>listing_id', listingIds)) : { data: [] },
  ]);
  const failed = posters.error || helpers.error || sellers.error;
  if (failed) throw new Error(`Instructions read failed: ${failed.message}`);
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return [
    ...sellers.data.flatMap((rule) => threads.filter((thread) => aboutItem(thread) && thread.subject_id === rule.config.listing_id).map((thread) => ({ rule, thread }))),
    ...posters.data.flatMap((rule) => threads.filter((thread) => thread.subject_id === rule.config.gig_id).map((thread) => ({ rule, thread }))),
    ...helpers.data.flatMap((rule) => first.data.filter((row) => row.rule_id === rule.id).map((row) => ({ rule, thread: byId.get(row.thread_id) }))),
  ];
}

/** Every 2 minutes (jobs/index.js): ends what ran out, answers what waits, the longest waiting first. Nothing here is due while the switch is off. */
async function runTalks({ now = Date.now() } = {}) {
  // First what a switch took away: an answer that came due while it was off isn't given now.
  await require('../job').suspendOff();
  const done = { ended: 0, looked: 0, stepped: 0, left: 0 };
  done.ended = (await store.expire()).length;
  // A payment that was only left, and two people of whom one blocked the other, keep nobody reserved.
  await require('../reserve').endLeftCheckouts(now).catch((err) => logger.warn('deals.left_payments_not_ended', { error: err.message }));
  await require('../reserve').letGoBlocked().catch((err) => logger.warn('deals.blocked_reservations_not_ended', { error: err.message }));
  // Reservations that ran out just now, or ended by something else: both are told.
  await require('../reserve').sweepEnded().catch((err) => logger.warn('deals.reservations_not_told', { error: err.message }));
  await items().store.settle().catch((err) => logger.warn('deals.item_talks_not_settled', { error: err.message }));
  // Before anyone is answered: what a seller allowed to be accepted (items/auto.js).
  await require('../items/auto').runAll(now).catch((err) => logger.warn('deals.auto_yes_failed', { error: err.message }));
  // And what a helper allowed to be said yes to (accept.js).
  await require('../accept').runAll(now).catch((err) => logger.warn('deals.auto_work_failed', { error: err.message }));
  // And whom a poster allowed to be reserved, or booked (autoReserve.js).
  await require('../autoReserve').runAll(now).catch((err) => logger.warn('deals.auto_reserve_failed', { error: err.message }));
  await sweep(now).catch((err) => logger.warn('deals.talk_sweep_failed', { error: err.message }));
  // From here, so that a busy run of the passes above leaves the answers their own time.
  const startedAt = Date.now();
  const owners = new Map();
  /** { owner, spent } while they may be spoken for, else null. Read once a run; the switches are asked again right before anything is said (stillOn). */
  const ownerOf = (rule) => {
    // In the quiet hours of something that repeats nobody is answered, whatever the answer would be; it waits for the morning.
    if (quietFor(rule.config, now)) return null;
    if (!owners.has(rule.id)) {
      owners.set(rule.id, (async () => {
        const owner = await talks.accountOf(rule.user_id);
        const item = ITEM_ROLES.includes(rule.config.role);
        // What a repeating one started speaks only while that switch is on.
        if (owner && rule.config.repeat_id && !(await learningOnOrThrow(owner))) return null;
        return owner && (await (item ? itemDealsOnOrThrow : dealsOnOrThrow)(owner)) && (await (item ? items().talks : talks).talkOnOrThrow(owner)) ? { owner, spent: (await store.sentBy(rule.id, now - DAY_MS)).length >= STEPS_A_DAY } : null;
      })());
    }
    return owners.get(rule.id);
  };
  // What is waiting is read once, in pages, before anything is written: a step moves its negotiation to the end of the line.
  const waiting = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin.from('DealThread').select(store.THREAD).eq('state', 'open').lte('updated_at', new Date(now - ANSWER_AFTER_MS).toISOString()).gt('expires_at', new Date(now).toISOString())
      .order('updated_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(`Negotiations read failed: ${error.message}`);
    if (data.length) waiting.push(...await spokenFor(data, now));
    if (data.length < PAGE || Date.now() - startedAt > RUN_MS / 2) break;
  }
  for (const { rule, thread } of waiting) {
    if (Date.now() - startedAt > RUN_MS) break;
    try {
      const found = await ownerOf(rule);
      if (!found) continue;
      done.looked += 1;
      const what = await (aboutItem(thread) ? items().run.turn : turn)(rule, found.owner, thread, now, { spent: found.spent });
      if (what === 'owner') done.left += 1;
      else if (what) done.stepped += 1;
    } catch (err) {
      logger.warn('deals.talks_failed', { ruleId: rule.id, threadId: thread.id, error: err.message });
    }
  }
  if (done.ended || done.stepped || done.left) logger.info('deals.talks_run', done);
  return done;
}

/** Notices that a stop in between may have lost, and the ends nobody tapped: only what nobody was told of yet. */
async function sweep(now) {
  const startedAt = Date.now();
  const { data, error } = await supabaseAdmin.from('DealThread').select(store.THREAD).gte('updated_at', new Date(now - SWEEP_MS).toISOString()).eq('told_end', false).neq('state', 'committed').order('updated_at', { ascending: true }).limit(500);
  if (error) throw new Error(`Negotiations read failed: ${error.message}`);
  const untold = (data || []).filter((thread) => (['closed', 'expired'].includes(thread.state) || thread.told_revision < thread.revision) && thread.opener_id && thread.responder_id && thread.ended_reason !== 'blocked');
  const steps = await store.stepsOf(untold);
  for (const thread of untold) {
    if (Date.now() - startedAt > RUN_MS / 4) return;
    const last = steps.get(thread.id).at(-1);
    if (aboutItem(thread)) {
      const { read, tell: say, store: kept } = items();
      const listing = last && await read(thread.subject_id).catch(() => null);
      if (!listing) continue;
      if (['closed', 'expired'].includes(thread.state)) await say.ended(listing, thread);
      else await say.step({ listing, thread }, (await kept.stepsOf([thread])).get(thread.id).at(-1));
      continue;
    }
    const gig = last && await compare.readGig(thread.subject_id).catch(() => null);
    if (!gig) continue;
    if (['closed', 'expired'].includes(thread.state)) await tell.ended(gig, thread);
    else await tell.step({ gig, thread }, last);
  }
}

module.exports = { helperFacts, runTalks, begin, stopIfChanged, wouldSend, decide, turn, openings, ANSWER_AFTER_MS, STEPS_A_DAY, PROBES };
