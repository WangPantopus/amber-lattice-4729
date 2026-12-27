'use strict';

/**
 * What one person's instruction does next in a negotiation (docs/product/deal-agent/05-negotiation-contract.md, section 9). Rules alone, for one
 * side at a time: the same inputs always give the same answer, without a model, a database or a clock of its own.
 *
 * It gets that side's strategy, the offers both can see, and `allows`, a yes or no from guard.js. It never gets a limit, its own side's
 * included, and nothing at all of the other side's instruction. A price is always one the owner approved (their aim or their last offer),
 * never something between two numbers. What it does before the last word doesn't depend on the limit: only the final yes or pass does,
 * and a pass is the same whatever the reason.
 *
 *   { do: 'offer', terms, why }    a new offer
 *   { do: 'agree' | 'pass', why }  the last word
 *   { do: 'ask', about, why }      a question of an approved kind
 *   { do: 'owner', why }           its owner decides; the other side is told nothing
 */

const packet = require('./packet');

const mineOf = (steps, side) => steps.filter((step) => step.side === side && step.intent === 'proposal');
/** What is on the table from the other side: their newest offer, or the one an answer completed. */
const theirsOf = (steps, side) => [...steps].reverse().find((step) => step.side !== side && ['proposal', 'answer'].includes(step.intent)) || null;
const OFFERS_EACH = packet.TURNS / 2;

// ─── The poster ────────────────────────────────────────────────────────────

/** What the owner would pay for this package: their price, and what they said some more work is worth to them. */
function posterPrice(base, offer, strategy) {
  const extra = strategy.trades.filter((trade) => trade.kind === 'include' && packet.answerIn(offer, trade.key) === 'included').reduce((sum, trade) => sum + trade.up_to_cents, 0);
  return base + extra;
}

/** What an offer still leaves open, and which of the owner's musts it leaves out. */
function posterGaps(offer, strategy) {
  const canBring = new Set(strategy.trades.filter((trade) => trade.kind === 'supply').map((trade) => trade.key));
  const said = strategy.must.map((key) => ({ key, answer: packet.answerIn(offer, key), canBring: canBring.has(key) }));
  return {
    // Also what isn't a must: nobody can like terms that leave something unsaid.
    open: offer.answers.filter((item) => item.answer === 'unsure').map((item) => item.key),
    missing: said.filter((item) => (item.answer === 'excluded') || (item.answer === 'poster' && !item.canBring)).map((item) => item.key),
  };
}

/** The owner's package in answer to this one: their must-haves, the helper's time, and what the helper asked them to bring if they can. */
function posterPackage(offer, strategy, base) {
  const canBring = new Set(strategy.trades.filter((trade) => trade.kind === 'supply').map((trade) => trade.key));
  const answers = offer.answers.map(({ key, answer }) => {
    if (canBring.has(key) && ['excluded', 'poster'].includes(answer)) return { key, answer: 'poster' };
    if (strategy.must.includes(key)) return { key, answer: 'included' };
    return { key, answer: answer === 'included' ? 'included' : 'excluded' };
  });
  const total = posterPrice(base, { answers }, strategy);
  const extras = offer.extras.reduce((sum, item) => sum + item.amount_cents, 0) < total ? offer.extras : [];
  return { ...offer, total_cents: total, answers, extras, reason_codes: [] };
}

/**
 * @param {object} input
 * @param {Array} input.steps  The thread's steps, oldest first: { side: 'poster' | 'helper', intent, terms }
 * @param {object} input.strategy  { must, target_cents, last_cents, priority, trades, questions }
 * @param {(offer) => boolean} input.allows
 * @param {(offer) => boolean} [input.beaten]  Whether another offer the owner has now is better by their own priority
 */
function forPoster({ gig, steps, strategy, allows, beaten = () => false }) {
  if (steps[steps.length - 1]?.intent === 'question') return { do: 'owner', why: 'question' };
  const theirs = theirsOf(steps, 'poster');
  if (!theirs) return { do: 'owner', why: 'nothing_said' };
  const offer = theirs.terms;
  const mine = mineOf(steps, 'poster');
  const asked = steps.some((step) => step.side === 'poster' && step.intent === 'question');
  const gaps = posterGaps(offer, strategy);
  const open = packet.openPoints(gig, offer).filter((item) => (item.key ? gaps.open.includes(item.key) : gig.time_window_end));
  if (!asked) {
    const about = open.filter((item) => strategy.questions.includes(item.kind));
    if (about.length) return { do: 'ask', about, why: 'open' };
  }
  if (gaps.open.length && (asked || mine.length)) return { do: 'owner', why: 'unsaid' };
  const left = OFFERS_EACH - mine.length;
  // Their aim while the first offer is still to come, then the last one they'd make.
  const step = left === OFFERS_EACH ? strategy.target_cents : strategy.last_cents;
  if (left === OFFERS_EACH && !step) return { do: 'owner', why: 'no_basis' };
  const whole = !gaps.missing.length && !gaps.open.length;
  const good = whole && (step ? offer.total_cents <= posterPrice(step, offer, strategy) : false);
  // Good, but another they have now is better: theirs to weigh. That says no more than their aim would.
  if (good && beaten(offer)) return { do: 'owner', why: 'beaten' };
  if (good) return allows(offer) ? { do: 'agree', why: 'fits' } : { do: 'pass', why: 'limit' };
  if (left > 0 && step) {
    const next = posterPackage(offer, strategy, step);
    const last = mine[mine.length - 1]?.terms;
    // Never more than was asked for a whole job, and never the same again.
    const worth = !(whole && next.total_cents >= offer.total_cents) && (!last || packet.isBetterFor('helper', last, next));
    if (worth) return { do: 'offer', terms: next, why: mine.length ? 'last_offer' : gaps.missing.length ? 'missing' : 'price' };
  }
  if (!whole) return { do: 'pass', why: 'missing' };
  if (beaten(offer)) return { do: 'pass', why: 'beaten' };
  return allows(offer) ? { do: 'agree', why: 'within' } : { do: 'pass', why: 'limit' };
}

// ─── The helper ────────────────────────────────────────────────────────────

/** What a job asks beyond what the owner said they can do or bring: theirs to answer, never guessed. */
const beyond = (offer, strategy) => offer.answers.filter(({ key, answer }) => answer === 'included' && !strategy.covers.includes(key)).map((item) => item.key);

/**
 * @param {object} input.strategy  { covers, target_cents_per_hour, last_cents_per_hour }
 * @param {(offer, perHour) => boolean} input.pays  Whether an offer pays this much for an hour, by the owner's own costs
 * @param {(offer, perHour) => number|null} input.priceFor  The least whole-dollar total that does
 * @param {(window|null, minutes) => object|null} input.room  Their own free time for it: the same window when it is free, another, or null
 */
function forHelper({ steps, strategy, allows, pays, priceFor, room }) {
  if (steps[steps.length - 1]?.intent === 'question') return { do: 'owner', why: 'question' };
  const theirs = theirsOf(steps, 'helper');
  if (!theirs) return { do: 'owner', why: 'nothing_said' };
  const offer = theirs.terms;
  if (beyond(offer, strategy).length) return { do: 'owner', why: 'unsure_scope' };
  const mine = mineOf(steps, 'helper');
  const left = OFFERS_EACH - mine.length;
  const step = left === OFFERS_EACH ? strategy.target_cents_per_hour : strategy.last_cents_per_hour;
  if (left === OFFERS_EACH && !step) return { do: 'owner', why: 'no_basis' };
  const window = room(offer.window, offer.duration_minutes);
  // Without a time nothing can be kept free for it: one is suggested with the next offer, or the owner says.
  if (!offer.window && !(left > 0 && step && window)) return { do: 'owner', why: 'no_time' };
  const free = Boolean(offer.window && window && Date.parse(window.start) === Date.parse(offer.window.start) && Date.parse(window.end) === Date.parse(offer.window.end));
  if (free && step && pays(offer, step)) return allows(offer) ? { do: 'agree', why: 'fits' } : { do: 'pass', why: 'limit' };
  if (left > 0 && step && window) {
    const next = { ...offer, window, duration_minutes: Math.round((Date.parse(window.end) - Date.parse(window.start)) / 60000), reason_codes: [] };
    const total = priceFor(next, step);
    const last = mine[mine.length - 1]?.terms;
    if (total) {
      next.total_cents = Math.max(offer.total_cents, total);
      const worth = packet.digest(next, 0) !== packet.digest(offer, 0) && (!last || packet.isBetterFor('poster', last, next));
      if (worth) return { do: 'offer', terms: next, why: free ? (mine.length ? 'last_offer' : 'price') : 'time' };
    }
  }
  if (!free) return { do: 'pass', why: 'time' };
  return allows(offer) ? { do: 'agree', why: 'within' } : { do: 'pass', why: 'limit' };
}

/** A first offer for a job that fits: everything it asks, at the owner's aim, in their first free time. */
function openForHelper({ whole, strategy, priceFor, room }) {
  if (beyond(whole, strategy).length) return { do: 'owner', why: 'unsure_scope' };
  if (!strategy.target_cents_per_hour) return { do: 'owner', why: 'no_basis' };
  const window = room(null, whole.duration_minutes);
  if (!window) return { do: 'pass', why: 'time' };
  const terms = { ...whole, window, duration_minutes: Math.round((Date.parse(window.end) - Date.parse(window.start)) / 60000) };
  const total = priceFor(terms, strategy.target_cents_per_hour);
  return total ? { do: 'offer', terms: { ...terms, total_cents: total }, why: 'open' } : { do: 'owner', why: 'no_basis' };
}

module.exports = { forPoster, forHelper, openForHelper, posterGaps };
