'use strict';

/**
 * What an item is, as facts its seller confirmed (docs/product/deal-agent/07-items-contract.md, section 3). The rows come only from the list for its
 * kind (config/itemFacts.js). Words, photos and models can suggest an answer; nothing is a fact before the seller's own tap, and what
 * was never confirmed is "not said", never a no.
 */

const { LISTING_CONDITIONS } = require('../../../constants/marketplace');
const { KINDS, factsOf, factOf, kindsIn, kindFrom } = require('../../../config/itemFacts');
const words = require('../words');
const { DealError } = require('../switches');

const bad = (code, message, more) => new DealError(400, code, message, more);
const kindOf = (listing) => (KINDS[listing?.item_facts?.kind] ? listing.item_facts.kind : null);
const kindFits = (kind, category) => kindsIn(category).includes(kind);
const nounOf = (listing) => KINDS[kindOf(listing)]?.noun || 'item';
/** The confirmed answer, or null. */
const valueOf = (listing, key) => (kindOf(listing) && factOf(kindOf(listing), key) ? listing.item_facts.facts?.[key]?.value ?? null : null);

// ─── In words ──────────────────────────────────────────────────────────────

const inches = (value) => String(Math.round(value * 10) / 10);
/** "The legs come off", "Three seats", "84 × 36 × 33 in" */
function textOf(fact, value) {
  if (fact.type === 'yes_no') return fact[value];
  if (fact.type === 'count') return fact.unit === 'inch' ? `${value} inches` : `${words.numberWord(value)} ${words.plural(value, fact.unit, fact.units)}`;
  return `${inches(value.w)} × ${inches(value.d)} × ${inches(value.h)} in`;
}
/** "the legs come off", inside "Anyone who can see this listing will see that …" */
const seesOf = (fact, value) => (fact.type === 'yes_no' ? fact.sees[value] : fact.type === 'count' ? `it has ${words.lower(textOf(fact, value))}` : `it is ${textOf(fact, value)}`);
/** "the legs are removable", inside "The seller confirmed that …" */
const confirmedOf = (fact, value) => (fact.type === 'yes_no' ? fact.confirmed[value] : seesOf(fact, value));

/** Everything the seller confirmed, as everyone reads it. */
function rows(listing) {
  return factsOf(kindOf(listing)).filter((fact) => valueOf(listing, fact.key) != null).map((fact) => {
    const { value, at } = listing.item_facts.facts[fact.key];
    return { key: fact.key, label: fact.label, text: textOf(fact, value), value, confirmed_by: 'seller', confirmed_at: at };
  });
}
/** What nobody has said yet: what a person may ask. */
const missing = (listing) => factsOf(kindOf(listing)).filter((fact) => valueOf(listing, fact.key) == null);

/** The version of the last change of one key that people with an offer should look at (listing_review_version in the database). */
const reviewAt = (one) => one?.rv ?? (one?.review ? one.v : 0);
/** The newest version at which this item became something else to agree on: a correction, or other hours (deal_item_moved in the database). */
const movedAt = (listing) => Math.max(0, ...Object.entries(listing.facts_changed || {}).map(([key, one]) => Math.max(reviewAt(one), key === 'handoff' ? one.v : 0)));
const CHANGED_WORDS = {
  price: (listing) => (listing.is_free ? 'It’s free now' : listing.price ? `The price is ${words.dollars(Number(listing.price) * 100)} now` : 'The price changed'),
  // Named, so that an app that still has the old hours can show both.
  handoff: (listing) => { const now = require('./handoff').view(listing); return now ? `Now: ${[now.pickup?.line, now.delivery && `${now.delivery.line}, ${now.delivery.when}`].filter(Boolean).join('; ')}` : 'Pickup and delivery aren’t said any more'; },
  kind: () => 'It’s listed as something else now',
};
const CONDITIONS = { new: 'new', like_new: 'like new', good: 'good', fair: 'fair', for_parts: 'for parts' };
/** What changed after `version`, newest first: [{ key, line, review }]. `review`: people who made an offer before it look again. */
function changesSince(listing, version) {
  if (version == null) return [];
  return Object.entries(listing.facts_changed || {}).filter(([, one]) => one.v > version).sort(([, a], [, b]) => b.v - a.v).map(([key, one]) => {
    const fact = factOf(kindOf(listing), key);
    const value = fact && valueOf(listing, key);
    const line = key === 'condition' ? `Condition: ${CONDITIONS[listing.condition] || 'not said'}` : CHANGED_WORDS[key]?.(listing) || (fact ? (value == null ? `${fact.label}: no longer confirmed` : textOf(fact, value)) : 'Something about it changed');
    return { key, line, review: reviewAt(one) > version };
  });
}
/** Whether something people should know changed after this offer was made or last kept (listing_offer_is_outdated in the database). */
const isOutdated = (listing, offer) => changesSince(listing, offer.facts_version).some((one) => one.review);

// ─── What a seller saves ───────────────────────────────────────────────────

function cleanValue(fact, value) {
  const wrong = () => bad('FACT_INVALID', `Check your answer: ${fact.label}.`, { field: fact.key });
  if (fact.type === 'yes_no') { if (!['yes', 'no'].includes(value)) throw wrong(); return value; }
  if (fact.type === 'count') { if (!Number.isInteger(value) || value < fact.min || value > fact.max) throw wrong(); return value; }
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join() !== 'd,h,w') throw wrong();
  for (const side of ['w', 'd', 'h']) if (typeof value[side] !== 'number' || !(value[side] > 0) || value[side] > fact.max || Math.round(value[side] * 10) !== value[side] * 10) throw wrong();
  return { w: value.w, d: value.d, h: value.h };
}

/**
 * The facts to store: `given` is { kind, facts: { key: value | null } }, answers the seller tapped. A key that isn't named stays as it was,
 * and null takes one back. Answers null for a category without a list. `via`: 'listing', or 'question' for an answer to one.
 */
function clean(given, { category, before = null, via = 'listing', at = new Date() }) {
  const kinds = kindsIn(category);
  if (!kinds.length) return null;
  const kind = given?.kind ?? before?.kind;
  if (!kind) return null;
  if (!kinds.includes(kind)) throw bad('ITEM_KIND_UNKNOWN', 'Choose what it is from the list.', { field: 'kind' });
  const facts = {};
  for (const [key, one] of Object.entries(before?.facts || {})) if (factOf(kind, key)?.type === factOf(before.kind, key)?.type) facts[key] = one;
  for (const [key, value] of Object.entries(given?.facts || {})) {
    const fact = factOf(kind, key);
    if (!fact) throw bad('FACT_UNKNOWN', 'One of these isn’t on the list for this kind of thing.', { field: key });
    if (value === null) { delete facts[key]; continue; }
    const checked = cleanValue(fact, value);
    // The same answer again is no news.
    if (JSON.stringify(facts[key]?.value) === JSON.stringify(checked)) continue;
    facts[key] = { value: checked, at: at.toISOString(), via, ...(fact.drawback === checked ? { drawback: true } : {}) };
  }
  return { kind, facts };
}

/** Answers the words suggest, for the seller to check: { key: value }. Never stored by themselves. */
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
function suggested(kind, text) {
  const out = {};
  const said = String(text || '').slice(0, 5000);
  for (const fact of factsOf(kind)) {
    if (fact.type === 'yes_no') {
      if (fact.denies?.test(said)) out[fact.key] = 'no';
      else if (fact.says?.test(said)) out[fact.key] = 'yes';
    } else if (fact.type === 'count') {
      const found = fact.says?.exec(said)?.[1];
      const value = NUMBERS[String(found || '').toLowerCase()] || Number(found);
      if (Number.isInteger(value) && value >= fact.min && value <= fact.max) out[fact.key] = value;
    }
  }
  return out;
}

const plain = (fact) => ({
  key: fact.key, type: fact.type, label: fact.label, question: fact.question,
  ...(fact.type === 'yes_no' ? { choices: [{ value: 'yes', label: fact.yes }, { value: 'no', label: fact.no }], will_see: { yes: `Anyone who can see this listing will see that ${fact.sees.yes}.`, no: `Anyone who can see this listing will see that ${fact.sees.no}.` } } : {}),
  ...(fact.type === 'count' ? { min: fact.min, max: fact.max, unit: fact.units } : {}), ...(fact.type === 'size' ? { max: fact.max, unit: 'in' } : {}),
});

/** GET /api/listings/item-facts: the list for a category, with the kind and the answers these words suggest. `from`: 'photos' or 'words'. */
function catalogue({ category, kind = null, text = '', from = 'words' }) {
  const kinds = kindsIn(category);
  const guessed = kindFrom(text, category);
  const chosen = kinds.includes(kind) ? kind : guessed;
  const maybe = suggested(chosen, text);
  return {
    category, kinds: kinds.map((key) => ({ kind: key, label: KINDS[key].label })), kind: chosen, kind_suggested: !kinds.includes(kind) && Boolean(guessed),
    facts: factsOf(chosen).map((fact) => ({ ...plain(fact), suggested: maybe[fact.key] ?? null })),
    needs_loading: Boolean(KINDS[chosen]?.big),
    note: Object.keys(maybe).length ? `From your ${from}. Check each one: only what you confirm is shown as a fact.` : null,
  };
}

// ─── What a buyer needs ────────────────────────────────────────────────────

/**
 * A buyer's must against what is confirmed: 'yes', 'no', or 'unsaid'. A must is { key, value } for a yes or no, { key, min } for a number and
 * { key, max: { w, d, h } } for a size.
 */
function meets(listing, must) {
  const value = valueOf(listing, must.key);
  if (value == null) return 'unsaid';
  if (must.min != null) return value >= must.min ? 'yes' : 'no';
  if (must.max) return ['w', 'd', 'h'].every((side) => must.max[side] == null || value[side] <= must.max[side]) ? 'yes' : 'no';
  return value === must.value ? 'yes' : 'no';
}
/** "Electric", "Three seats or more", "At most 60 in wide" */
function mustText(kind, must) {
  const fact = factOf(kind, must.key);
  if (!fact) return null;
  if (fact.type === 'count') return `${fact.unit === 'inch' ? `${must.min} inches` : `${words.numberWord(must.min)} ${words.plural(must.min, fact.unit, fact.units)}`} or more`;
  if (fact.type === 'size') return words.capital(`at most ${words.listed([['w', 'wide'], ['d', 'deep'], ['h', 'tall']].filter(([side]) => must.max?.[side] != null).map(([side, word]) => `${inches(must.max[side])} in ${word}`))}`);
  return must.value === fact.want.answer ? fact.want.label : fact[must.value];
}
/** A buyer's musts, checked against the list for the kind they look for. */
function cleanMusts(kind, given) {
  const seen = new Set();
  return (given || []).map((must) => {
    const fact = factOf(kind, must?.key);
    if (!fact || seen.has(must.key)) throw bad('FACT_UNKNOWN', 'One of these isn’t on the list for this kind of thing.', { field: 'must' });
    seen.add(must.key);
    if (fact.type === 'count') return { key: fact.key, min: cleanValue(fact, must.min) };
    if (fact.type === 'yes_no') return { key: fact.key, value: cleanValue(fact, must.value) };
    const sides = Object.entries(must.max || {}).filter(([side, value]) => ['w', 'd', 'h'].includes(side) && value != null);
    if (!sides.length || sides.some(([, value]) => typeof value !== 'number' || !(value > 0) || value > fact.max)) throw bad('FACT_INVALID', `Check your answer: ${fact.label}.`, { field: 'must' });
    return { key: fact.key, max: Object.fromEntries(sides) };
  });
}

const conditionText = (listing) => (listing.condition ? `${words.capital(CONDITIONS[listing.condition])}${listing.condition === 'for_parts' ? '' : ' condition'}`.replace('New condition', 'New').replace('Like new condition', 'Like new') : null);
/** Whether an item is in this condition or better. Not said is not better. */
const conditionReaches = (listing, least) => !least || (Boolean(listing.condition) && LISTING_CONDITIONS.indexOf(listing.condition) <= LISTING_CONDITIONS.indexOf(least));

/** "in good condition", "new", "for parts": after the name of a thing. */
const inCondition = (condition) => ({ new: 'that were new', for_parts: 'for parts' }[condition] || `in ${CONDITIONS[condition]} condition`);

module.exports = { reviewAt, movedAt, inCondition, KINDS, kindOf, kindFits, nounOf, valueOf, factOf, factsOf, textOf, seesOf, confirmedOf, rows, missing, changesSince, isOutdated, clean, cleanValue, catalogue, plain, meets, mustText, cleanMusts, conditionText, conditionReaches, CONDITIONS };
