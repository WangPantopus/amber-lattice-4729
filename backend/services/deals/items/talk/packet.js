'use strict';

/**
 * What crosses the line between a buyer and a seller who discuss an item (docs/product/deal-agent/07-items-contract.md, section 9): the price, how and
 * when it changes hands, and who loads. The same fields as an offer's (items/offers.js), checked the same way. No words, no limit, no
 * address. Whoever sends it, a person or an instruction, it goes through here. Pure.
 */

const { createHash } = require('node:crypto');
const words = require('../../words');
const offers = require('../offers');
const handoff = require('../handoff');

const SCHEMA = 1;
const TURNS = 4;
const ms = (value) => (value ? Date.parse(value) : null);

/** The packet as it is stored, from checked terms of an offer. */
const wrap = (terms, reasons = []) => ({
  schema: SCHEMA, currency: 'USD', total_cents: terms.total_cents, item_cents: terms.item_cents, delivery_cents: terms.delivery_cents, handoff: terms.handoff,
  window: terms.window ? { start: new Date(terms.window.start).toISOString(), end: new Date(terms.window.end).toISOString(), zone: terms.window.zone } : null, loading: terms.loading ?? null, reason_codes: reasons,
});
/** The terms as an offer holds them. */
const asOffer = ({ total_cents: total, item_cents: item, delivery_cents: delivery, handoff: way, window, loading }) => ({ total_cents: total, item_cents: item, delivery_cents: delivery, handoff: way, window, loading });

/** With another price: the item's changes, never the delivery's, which is the seller's own. */
const priced = (terms, totalCents) => ({ ...terms, total_cents: totalCents, item_cents: totalCents - terms.delivery_cents, reason_codes: [] });

const sameTime = (a, b) => ms(a.window?.start) === ms(b.window?.start) && ms(a.window?.end) === ms(b.window?.end);
/** The same terms about the item as it is now (`version`: facts.movedAt) have the same digest, whoever sent them and why. */
const digest = (terms, version = 0) => createHash('sha256').update(JSON.stringify([SCHEMA, version, terms.total_cents, terms.delivery_cents, terms.handoff, ms(terms.window?.start), ms(terms.window?.end), terms.loading ?? null])).digest('hex');

/** Whether an offer's terms are these. */
const isSame = (a, b) => Boolean(a && b) && digest(a) === digest(b);

/** What is different, as codes, worked out from the two offers: a reason is always true and never says more. */
function reasonsBetween(before, after) {
  if (!before) return [];
  return [
    after.total_cents < before.total_cents && 'PRICE_LOWER', after.total_cents > before.total_cents && 'PRICE_HIGHER', after.handoff !== before.handoff && 'HANDOFF_CHANGED',
    !sameTime(before, after) && 'TIME_CHANGED', before.loading !== after.loading && 'LOADING_CHANGED',
  ].filter(Boolean);
}

/** Whether a sender's later offer is worth a turn: a better price for the other one, or loading; or, at the same price, another way or another
 * time they can use. Another time at a worse price is a step back (design, page 31). */
function isBetterFor(recipient, before, after) {
  if (recipient === 'seller' ? after.total_cents > before.total_cents : after.total_cents < before.total_cents) return true;
  if (after.loading !== before.loading && after.loading === (recipient === 'seller' ? 'buyer' : 'seller')) return true;
  return after.total_cents === before.total_cents && (after.handoff !== before.handoff || !sameTime(before, after));
}

/** The difference between two offers in plain words, for one reader: ["$40 more", "You load it"]. */
function differences(before, after, { reader, now }) {
  if (!before) return [];
  const more = after.total_cents - before.total_cents;
  const out = [];
  if (more) out.push(`${words.dollars(Math.abs(more))} ${more > 0 ? 'more' : 'less'}`);
  if (after.handoff !== before.handoff) out.push(after.handoff === 'delivery' ? 'Delivered instead of picked up' : 'Picked up instead of delivered');
  if (!sameTime(before, after)) {
    // On the same day only the hours moved, and the day stands with the offer.
    const at = (terms) => offers.localWindow(terms);
    const sameDay = after.window && before.window && at(after)[0].hasSame(at(before)[0], 'day');
    const said = (terms) => (sameDay ? words.range(...at(terms)) : offers.whenText(terms, now));
    out.push(after.window ? (before.window ? `${said(after)} instead of ${said(before)}` : said(after)) : 'No set time');
  }
  if (after.loading !== before.loading && after.handoff === 'pickup') out.push(after.loading === null ? 'Loading left open' : after.loading === reader ? 'You load it' : reader === 'buyer' ? 'The seller helps load' : 'The buyer loads it');
  return out;
}

const inSlot = (listing, terms) => !listing.handoff || handoff.inWindows(listing.handoff[terms.handoff], handoff.zoneOf(listing), terms.window);

module.exports = { isSame, TURNS, wrap, asOffer, priced, digest, reasonsBetween, isBetterFor, differences, sameTime, inSlot };
