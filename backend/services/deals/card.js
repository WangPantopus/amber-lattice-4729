'use strict';

/**
 * What a result, a bid or an offer shows first, the same for every app (docs/product/deal-agent/17-founder-review.md, 2.2, drawing 80): `card` beside
 * everything else that is said of it. The final price is the largest thing on it. Under it stands one difference that is on record, against that
 * listing's own asking price and never against anybody else's or a limit; and never a word of what was "saved". What can't be said is null, and an app draws
 * nothing there.
 */

const words = require('./words');
const facts = require('./items/facts');

const EVERYTHING = 'Everything you asked for';
/** "Saturday, 10–11 AM", "Today, 5–6 PM". `from`, `to`: by the clock of the place; without an end only when it starts. */
function whenText(from, to, now) {
  if (!from) return null;
  const days = Math.round(from.startOf('day').diff(now.setZone(from.zoneName).startOf('day'), 'days').days);
  return `${days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : words.longDay(from, now)}, ${to ? words.range(from, to) : words.hour(from)}`;
}
const priceOf = (cents) => (cents == null ? null : cents > 0 ? words.dollars(cents) : 'Free');
const NOTE = { delivery: 'delivered', pickup: 'pickup' };

/** "$45 below asking": both with the delivery or both without. A way the seller doesn't price can't be compared whole, so then only the item is. */
function differenceOf(listing, terms) {
  const asking = Math.round(Number(listing?.price || 0) * 100);
  if (!asking || !terms) return null;
  const way = terms.handoff === 'delivery' ? listing.handoff?.delivery?.price_cents : 0;
  const [asked, said] = way == null ? [asking, terms.item_cents] : [asking + way, terms.total_cents];
  return said != null && said > 0 && said < asked ? `${words.dollars(asked - said)} below asking` : null;
}

/** The first picture, the small one where there is one: as every other page of a listing resolves it. */
const pictureOf = (listing) => { const { normalizeMediaUrls } = require('../marketplace/marketplaceService'); return normalizeMediaUrls(listing?.media_thumbnails)[0] || normalizeMediaUrls(listing?.media_urls)[0] || null; };
/** For a thing without a picture: which drawing stands in its place. */
const kindOf = (listing) => ({ kind: facts.kindOf(listing) || null, category: listing?.category || null });

/** What they must have, in one line: said only of what is confirmed. `said`: find.mustsOf. `who`: "seller", or "owner" of a private match. */
function completeOf(said, kind, who = 'seller') {
  if (!said?.length || said.some((one) => one.answer !== 'yes')) return null;
  if (said.length > 1) return EVERYTHING;
  const [{ must, own }] = said;
  return `${facts.mustText(kind, must)}, ${own ? `the ${who} told you` : `confirmed by the ${who}`}`;
}

/** A thing: `item` { total, way } or terms. `why`: only on the one that is recommended. */
const ofThing = (listing, { cents, handoff = null, from = null, to = null, now, difference = null, complete = null, why = null, photo = undefined }) => ({
  price: priceOf(cents), price_note: cents > 0 && handoff ? NOTE[handoff] : null, difference, photo_url: photo === undefined ? pictureOf(listing) : photo, thing: kindOf(listing), when: whenText(from, to, now), complete_line: complete, why,
});

const SCOPE = { complete: EVERYTHING, partial: 'Not everything you asked for', unknown: 'Not everything is confirmed yet', none: null };
/** A bid. The person's portrait and reviews stand in `person`. */
const ofBid = ({ cents, from, to, now, scopeState, why = null }) => ({ price: priceOf(cents), price_note: cents > 0 ? 'total' : null, difference: null, photo_url: null, thing: null, when: whenText(from, to, now), complete_line: SCOPE[scopeState] ?? null, why });

module.exports = { EVERYTHING, whenText, differenceOf, completeOf, ofThing, ofBid };
