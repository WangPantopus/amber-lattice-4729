'use strict';

/**
 * Private matching of what a person is looking for to the items people nearby have put up (spec §4 Sub-Wave 2C,
 * D2-INV-4; contract addendum 2C.7). Pure: the service reads the rows, checks blocks and verification, and asks here
 * whether the words, the mode, the price and the distance fit. Distances are only ever taken between the centres of
 * the two homes' cells on the engine's fixed grid, about a mile wide (serializer.coarsePoint: the same cell every
 * time for a home), never between the stored points, so neither a match, a "no match" nor a distance read many times
 * can be used to find a home.
 */

const { haversineMiles } = require('../../../utils/geo');
const serializer = require('../serializer');
const candidates = require('../candidates');

const MILE = 1609.344;

// Words that say nothing about the thing itself.
const STOP = new Set(['a', 'an', 'the', 'for', 'of', 'to', 'in', 'on', 'my', 'me', 'i', 'im', 'we', 'our', 'is', 'it', 'and', 'or', 'with',
  'looking', 'look', 'need', 'needs', 'want', 'wanted', 'buy', 'buying', 'borrow', 'rent', 'renting', 'get', 'find', 'any', 'some',
  'used', 'new', 'good', 'nice', 'cheap', 'free', 'under', 'below', 'around', 'about', 'less', 'than', 'please', 'anyone', 'have', 'has',
  'this', 'that', 'something', 'anything', 'thing', 'things', 'stuff', 'item', 'items', 'weekend', 'week', 'today', 'tomorrow', 'day', 'days', 'few', 'couple', 'one', 'two',
  // Money ("a bike for 70 dollars"); a whole price phrase ("70 bucks max") is cut out before by wants.queryOf.
  'dollar', 'dollars', 'usd', 'cent', 'cents']);

const stem = (word) => (word.length > 3 && word.endsWith('ies') ? `${word.slice(0, -3)}y`
  : word.length > 4 && word.endsWith('es') && /(?:s|x|z|ch|sh)es$/.test(word) ? word.slice(0, -2)
    : word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);

/** The words of a phrase that name the thing: lower case, no prices, no filler, singular. */
function tokens(phrase) {
  const out = [];
  for (const raw of String(phrase || '').toLowerCase().replace(/\$\s?\d[\d,.]*/g, ' ').split(/[^a-z0-9]+/)) {
    if (raw.length < 2 || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    const word = stem(raw);
    if (!out.includes(word)) out.push(word);
  }
  return out;
}

// What the thing is for ("a tile saw for the bathroom", "so I can ..."): said after its name, never required of an item.
const PURPOSE = /\b(?:for|so(?: that)?|because)\b/gi;

/**
 * A want's words in two parts: the ones that name the thing (each one required of an item) and what it is for (not
 * required). Split at the first purpose word with a naming word before it, so "Looking for a tile saw" stays whole.
 * @returns {{ named: string[], extra: string[], cut: number|null, word: string|null }}
 */
function splitWant(phrase) {
  const text = String(phrase || '');
  for (const found of text.matchAll(PURPOSE)) {
    const named = tokens(text.slice(0, found.index));
    if (named.length) return { named, extra: tokens(text.slice(found.index + found[0].length)), cut: found.index, word: found[0].toLowerCase() };
  }
  return { named: tokens(text), extra: [], cut: null, word: null };
}

/** Every word an item can be found by: its name, make, model, category and the values of its facts. */
function itemWords(specs) {
  const facts = Array.isArray(specs?.facts) ? specs.facts.map((fact) => fact.value) : [];
  return new Set(tokens([specs?.title, specs?.brand, specs?.model, String(specs?.category || '').replace(/_/g, ' '), ...facts].filter(Boolean).join(' ')));
}

/**
 * Whether the item is the kind of thing asked for. Every word that names the thing is in the item's words (what it is
 * for need not be); or the category is
 * the same and at least half of them are. An ask with no naming word at all matches by category alone.
 */
function wordsFit(want, specs) {
  const asked = splitWant(want?.query).named;
  const sameCategory = Boolean(want?.category) && want.category === specs?.category;
  if (!asked.length) return sameCategory;
  const words = itemWords(specs);
  const hits = asked.filter((word) => words.has(word)).length;
  return hits === asked.length || (sameCategory && hits >= Math.ceil(asked.length / 2));
}

/** What a person pays to take it: the asking price, a day's rent, or nothing. */
function priceOf(mode, terms) {
  if (mode === 'item_sale') return Number(terms?.ask_cents) || 0;
  if (mode === 'item_rent') return Number(terms?.rent_day_cents) || 0;
  return 0;
}

const modeFits = (want, mode) => Array.isArray(want?.modes) && want.modes.includes(mode);
const priceFits = (want, mode, terms) => want?.max_price_cents == null || priceOf(mode, terms) <= want.max_price_cents;

/** The centre of the grid cell a home's point falls in, or null with no point. */
function coarse(point) {
  const latitude = Number(point?.latitude);
  const longitude = Number(point?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return serializer.coarsePoint({ latitude, longitude });
}

/** Miles between two homes' cells, or null when either has no point. Two homes in one cell are 0 apart. */
function coarseMiles(a, b) {
  const from = coarse(a);
  const to = coarse(b);
  return from && to ? haversineMiles(from.latitude, from.longitude, to.latitude, to.longitude) : null;
}

/** As anyone reads a distance: half-mile bands, never under a half (the engine's own words). */
function distanceShown(miles) {
  if (!Number.isFinite(miles)) return { distance_miles: null, distance_text: null };
  const shown = candidates.distanceOf(miles * MILE);
  return { distance_miles: shown.miles, distance_text: shown.text };
}

/**
 * Whether an open item answers a want.
 * @param {object} want      scope_packet.item_want of the want
 * @param {{ mode: string, specs: object, terms: object }} item
 * @param {number|null} miles  coarseMiles(the want's home, the item's home)
 */
function fits(want, item, miles) {
  if (!modeFits(want, item.mode) || !priceFits(want, item.mode, item.terms) || !wordsFit(want, item.specs)) return false;
  // Each cell's centre is within about three quarters of a mile of its home.
  return miles != null && miles <= Number(want.radius_miles || 0) + 0.75;
}

module.exports = { tokens, splitWant, itemWords, wordsFit, modeFits, priceFits, priceOf, coarse, coarseMiles, distanceShown, fits };
