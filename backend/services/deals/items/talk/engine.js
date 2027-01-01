'use strict';

/**
 * What a buyer's or a seller's instruction does next about an item (docs/product/deal-agent/07-items-contract.md, section 9). The rules of
 * services/deals/talk/engine.js, with an item's terms: rules alone, for one side at a time, without a model, a database or a clock.
 *
 * It gets that side's strategy, the offers both can see, and `allows`, a yes or no about the owner's own limit. It never gets a limit, its
 * own side's included, and nothing of the other side's instruction. A price is always one the owner approved, never something between
 * two numbers. What it does before the last word doesn't depend on the limit, and a pass is the same whatever the reason.
 *
 *   { do: 'offer', terms, why }    a new offer
 *   { do: 'agree' | 'pass', why }  the last word
 *   { do: 'owner', why }           its owner decides; the other side is told nothing
 */

const packet = require('./packet');

const OFFERS_EACH = packet.TURNS / 2;
const mineOf = (steps, side) => steps.filter((step) => step.side === side && step.intent === 'proposal');
const theirsOf = (steps, side) => [...steps].reverse().find((step) => step.side !== side && step.intent === 'proposal') || null;

/**
 * @param {Array} input.steps  The thread's steps, oldest first: { side: 'buyer' | 'seller', intent, terms }
 * @param {object} input.strategy  { target_cents, last_cents, loading }  The prices are the item's alone, as its asking price is: what a delivery
 *   costs comes on top. `loading`: 'buyer' when they have to load it
 * @param {(terms) => boolean} input.allows
 * @param {(terms) => object|null} input.room  The hours the seller can do for it: the same window when it suits them, another, or null
 * @param {(terms) => boolean} [input.beaten]  Whether another offer the owner has now is better by their own strategy
 */
function forSeller({ steps, strategy, allows, room, beaten = () => false }) {
  const theirs = theirsOf(steps, 'seller');
  if (!theirs) return { do: 'owner', why: 'nothing_said' };
  const offer = theirs.terms;
  const mine = mineOf(steps, 'seller');
  const left = OFFERS_EACH - mine.length;
  // What they'd come down to first, then the last one they'd make.
  const step = left === OFFERS_EACH ? strategy.target_cents : strategy.last_cents;
  if (left === OFFERS_EACH && !step) return { do: 'owner', why: 'no_basis' };
  const window = room(offer);
  const inTime = Boolean(offer.window && window && packet.sameTime(offer, { window }));
  const loads = !(strategy.loading === 'buyer' && offer.handoff === 'pickup' && offer.loading !== 'buyer');
  const whole = inTime && loads;
  const good = whole && Boolean(step) && offer.item_cents >= step;
  // Good, but another they have now is better: theirs to weigh. That says no more than their first price would.
  if (good && beaten(offer)) return { do: 'owner', why: 'beaten' };
  if (good) return allows(offer) ? { do: 'agree', why: 'fits' } : { do: 'pass', why: 'limit' };
  if (left > 0 && step && window) {
    const next = packet.priced({ ...offer, window, loading: loads ? offer.loading : 'buyer' }, Math.max(step, offer.item_cents) + offer.delivery_cents);
    const last = mine[mine.length - 1]?.terms;
    // Never less than was offered, and never the same again.
    if (packet.digest(next) !== packet.digest(offer) && (!last || packet.isBetterFor('buyer', last, next))) return { do: 'offer', terms: next, why: mine.length ? 'last_offer' : !inTime ? 'time' : 'price' };
  }
  if (!inTime) return { do: 'pass', why: 'time' };
  if (!loads) return { do: 'pass', why: 'loading' };
  if (beaten(offer)) return { do: 'pass', why: 'beaten' };
  return allows(offer) ? { do: 'agree', why: 'within' } : { do: 'pass', why: 'limit' };
}

/** What the buyer would pay for this package: their price, and what the same day is worth to them. */
const worthTo = (base, terms, strategy, isToday) => base + (strategy.same_day_cents && isToday(terms) ? strategy.same_day_cents : 0);

/**
 * @param {object} input.strategy  { target_cents, last_cents, same_day_cents, can_load }
 * @param {(terms) => object|null} input.room  Hours that are in time for the buyer: the same window when it is, another of the seller's, or null
 * @param {(terms) => boolean} input.isToday
 * @param {(terms) => boolean} [input.beaten]  Whether another item that fits now is better by their own priority
 * @param {(terms) => string|null} [input.weighs]  Where what something is worth to them ("Worth to you") says otherwise than the price does: 'worth', this
 *   one is better after all, or 'beaten'. Then it is theirs to weigh. No amount and no answer to a seller is ever made from it.
 */
function forBuyer({ steps, strategy, allows, room, isToday, beaten = () => false, weighs = () => null }) {
  const theirs = theirsOf(steps, 'buyer');
  if (!theirs) return { do: 'owner', why: 'nothing_said' };
  const offer = theirs.terms;
  const mine = mineOf(steps, 'buyer');
  const left = OFFERS_EACH - mine.length;
  const step = left === OFFERS_EACH ? strategy.target_cents : strategy.last_cents;
  if (left === OFFERS_EACH && !step) return { do: 'owner', why: 'no_basis' };
  const window = room(offer);
  const inTime = Boolean(offer.window && window && packet.sameTime(offer, { window }));
  const loads = offer.handoff !== 'pickup' || offer.loading !== 'buyer' || strategy.can_load;
  const whole = inTime && loads;
  const good = whole && Boolean(step) && offer.total_cents <= worthTo(step, offer, strategy, isToday);
  const own = allows(offer) ? weighs(offer) : null;
  if (good && (own || beaten(offer))) return { do: 'owner', why: own || 'beaten' };
  if (good) return allows(offer) ? { do: 'agree', why: 'fits' } : { do: 'pass', why: 'limit' };
  if (left > 0 && step && window) {
    // The last one has everything they can give: loading it themself is worth something to the seller.
    const loading = offer.handoff !== 'pickup' ? null : !loads ? 'seller' : left === 1 && strategy.can_load ? 'buyer' : offer.loading;
    const shape = { ...offer, window, loading };
    const next = packet.priced(shape, Math.min(worthTo(step, shape, strategy, isToday), offer.total_cents));
    const last = mine[mine.length - 1]?.terms;
    if (next.item_cents >= 100 && packet.digest(next) !== packet.digest(offer) && (!last || packet.isBetterFor('seller', last, next))) return { do: 'offer', terms: next, why: mine.length ? 'last_offer' : !inTime ? 'time' : 'price' };
  }
  if (!inTime) return { do: 'pass', why: 'time' };
  if (!loads) return { do: 'pass', why: 'loading' };
  if (own) return { do: 'owner', why: own };
  if (beaten(offer)) return { do: 'pass', why: 'beaten' };
  return allows(offer) ? { do: 'agree', why: 'within' } : { do: 'pass', why: 'limit' };
}

/** A first offer for an item that fits, at the buyer's aim. `whole`: the item at the seller's own price and first hours in time. */
function openForBuyer({ whole, strategy, isToday }) {
  if (!strategy.target_cents) return { do: 'owner', why: 'no_basis' };
  if (whole.handoff === 'pickup' && whole.loading === 'buyer' && !strategy.can_load) return { do: 'owner', why: 'loading' };
  const total = worthTo(strategy.target_cents, whole, strategy, isToday);
  // They ask no more than the aim: that is a match to buy, not something to talk down.
  if (whole.total_cents <= total) return { do: 'owner', why: 'at_aim' };
  const terms = packet.priced(whole, total);
  return terms.item_cents >= 100 ? { do: 'offer', terms, why: 'open' } : { do: 'owner', why: 'no_basis' };
}

module.exports = { forSeller, forBuyer, openForBuyer };
