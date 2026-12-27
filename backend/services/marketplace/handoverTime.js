'use strict';

/**
 * A new time for a handover, which the two agree on themselves while a card is held (docs/product/deal-agent/09-commitment-contract.md, section 11.1). Until
 * the yes the old time stands. The database decides (change_item_time), under the same lock as everything that ends a sale; here are the words, and who hears what.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const handoff = require('../deals/items/handoff');
const { DealError } = require('../deals/switches');
const words = require('../deals/words');
const sales = require('./listingOfferService');

const MINUTE = 60 * 1000;
const QUARTER = 15 * MINUTE;
const DAY_MS = 24 * 60 * MINUTE;
// As the database counts them.
const SOON_MS = 30 * MINUTE;
const MOST_CHANGES = 2;
const MOST_EACH = 5;
// An end that the bank didn't say counts as the shortest one there is.
const SHORTEST_HOLD_MS = 4 * DAY_MS + 18 * 60 * MINUTE;
const LONGEST_MS = 12 * 60 * MINUTE;

const TWICE = 'The time was changed twice. If this one doesn’t work either, write to each other, or cancel.';
const OFTEN = 'You suggested a time five times. Write to each other instead.';
const mostBy = (hand, side) => (hand.times || []).filter((one) => one.by === side).length >= MOST_EACH;
const changes = (hand) => (hand.times || []).filter((one) => one.answer === 'yes').length;

const bankEnd = (held) => Date.parse(held.ends_at) || Date.parse(held.held_at) + SHORTEST_HOLD_MS;
/** The latest moment a new time can end, by the quarter hour: a day before the bank ends the hold. */
const latestEnd = (held) => Math.floor((bankEnd(held) - DAY_MS) / QUARTER) * QUARTER;
const within = (window, zone, now, near = true) => {
  const [from, to] = [words.at(window.start, zone), words.at(window.end, zone)];
  const day = near ? words.nearDay(from, now) : null;
  return `${['Today', 'Tomorrow'].includes(day) ? day.toLowerCase() : words.longDay(from, now)}, ${words.range(from, to)}`;
};
/** The one that waits, unless its hour has come or the card isn't held for so long any more. */
const open = (offer, held, ms) => { const waits = offer.handover?.time; return waits && Date.parse(waits.start) > ms && Date.parse(waits.end) <= bankEnd(held) - DAY_MS ? waits : null; };

/**
 * `now.time`, for a sale that stands as it was agreed on, before its handover begins (handover.view asks only then). `from`: when that is. `name`: the other
 * one's first name.
 */
function view(listing, offer, { reader, held, from, name = null, now: ms = Date.now() }) {
  const zone = handoff.zoneOf(listing);
  const now = words.at(ms, zone);
  const hours = (window) => words.nearHours(words.at(window.start, zone), words.at(window.end, zone), now);
  // Inside a sentence: "tomorrow, 4–5 PM", "Saturday, 4–5 PM".
  const agreed = within(offer.terms.window, zone, now);
  const hand = offer.handover || {};
  const waits = open(offer, held, ms);
  if (waits) {
    const mine = waits.by === reader;
    const it = { id: waits.id, mine, when: hours(waits), starts_at: waits.start, ends_at: waits.end, expires_at: new Date(Math.min(Date.parse(from), Date.parse(waits.start))).toISOString() };
    return { suggest: null, note: null, open: mine
      ? { ...it, title: 'You suggested another time', line: `Instead of ${agreed}, which stands until ${name || 'the other one'} says yes.`, yes: null, no: null, take_back: 'Take it back' }
      : { ...it, title: `${name || (reader === 'seller' ? 'The buyer' : 'The seller')} suggests another time`, line: `Instead of ${agreed}, which stands until you say yes.`, yes: 'Yes, that works', no: `No, keep ${agreed}`, take_back: null } };
  }
  const note = changes(hand) >= MOST_CHANGES ? TWICE : mostBy(hand, reader) ? OFTEN : null;
  if (note) return { suggest: null, open: null, note };
  const until = latestEnd(held);
  const soonest = Math.ceil((ms + SOON_MS + 5 * MINUTE) / QUARTER) * QUARTER;
  // Hardly an hour between now and the bank's end: nothing worth suggesting.
  if (until - soonest < SOON_MS) return null;
  // Nobody suggests more than twelve hours: a seller who is there from 7 AM to 9 PM is offered until 7 PM.
  const slots = handoff.slots(listing.handoff?.[offer.terms.handoff], zone, { now: ms, by: until, longest: true }).map((slot) => ({ ...slot, end: Math.min(slot.end, slot.start + LONGEST_MS) }))
    .filter((slot) => slot.start !== Date.parse(offer.terms.window.start) || slot.end !== Date.parse(offer.terms.window.end)).slice(0, 10);
  return {
    open: null, note: null,
    suggest: {
      label: 'Suggest another time', title: 'Suggest another time', send: 'Suggest it',
      line: `Until ${name || (reader === 'seller' ? 'the buyer' : 'the seller')} says yes, ${agreed} stands. It has to be over by ${words.near(words.at(until, zone), now)}${reader === 'seller' ? '' : ', a day before the bank ends the hold'}.`,
      from: new Date(soonest).toISOString(), until: new Date(until).toISOString(),
      choices: slots.map((slot) => ({ starts_at: new Date(slot.start).toISOString(), ends_at: new Date(slot.end).toISOString(), label: hours(slot) })),
    },
  };
}

// ─── What each of them can do ──────────────────────────────────────────────

/** Two instants from an app, or the refusal it shows. */
function read({ starts_at: from, ends_at: to }) {
  const [start, end] = [Date.parse(from), Date.parse(to)];
  if (!(end > start) || end - start > LONGEST_MS) throw new DealError(400, 'TIME_INVALID', 'Choose when it starts and when it ends.', { field: 'ends_at' });
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

function refusal(done, { side, name, zone }) {
  const by = (at) => words.near(words.at(at, zone), words.at(Date.now(), zone));
  switch (done.error) {
    case 'NOT_FOUND': return new DealError(404, 'OFFER_NOT_FOUND', 'Offer not found');
    case 'GONE': return new DealError(409, 'TIME_GONE', 'That suggestion isn’t open any more.');
    case 'BEGUN': return new DealError(409, 'TIME_GONE', 'It’s too late to move it here. Write to each other, or cancel.');
    case 'OPEN': return done.by === side ? new DealError(409, 'TIME_OPEN', 'You suggested one already. Take it back first.') : new DealError(409, 'TIME_OPEN', `${name} suggested another time first. Answer that one.`);
    case 'TWICE': return new DealError(409, 'TIME_ENOUGH', TWICE);
    case 'ENOUGH': return new DealError(409, 'TIME_ENOUGH', OFTEN);
    case 'SAME': return new DealError(400, 'TIME_SAME', 'That’s the time you have already.', { field: 'starts_at' });
    case 'SOON': return new DealError(400, 'TIME_INVALID', 'That’s too soon. Choose a later one.', { field: 'starts_at' });
    case 'LATE': return new DealError(400, 'TIME_INVALID', `It has to be over by ${by(done.until)}${side === 'seller' ? '' : ', a day before the bank ends the hold'}.`, { field: 'ends_at', until: new Date(done.until).toISOString() });
    case 'OUTDATED': return new DealError(409, 'OFFER_OUTDATED', side === 'buyer' ? 'The seller corrected something about this item. Look at it first.' : 'They have to look at what you corrected first.');
    case 'PROBLEM': return new DealError(409, 'PROBLEM_OPEN', 'We’re looking at a problem with this.');
    case 'PAYING': return new DealError(409, 'PAYMENT_PENDING', 'It’s being paid right now.');
    case 'OVER': return require('./handover').second(done, side);
    default: return new DealError(409, 'PAYMENT_NOT_READY', 'No card is held for this right now.');
  }
}

/** The first name, as its page has it. */
const firstOf = (userId) => require('../deals/talk/tell').firstOf(userId);

/** `what`: suggest, yes, no or take_back. Answers { offer }. */
async function change({ offerId, userId, listing, what, id = null, ...given }) {
  const offer = await sales.fetchOffer(offerId);
  const side = offer.buyer_id === userId ? 'buyer' : offer.seller_id === userId ? 'seller' : null;
  if (!side) throw new DealError(404, 'OFFER_NOT_FOUND', 'Offer not found');
  const more = what === 'suggest' ? read(given) : { id };
  const { data: done, error } = await supabaseAdmin.rpc('change_item_time', { p_offer_id: offerId, p_what: what, p_by: side, p_actor_id: userId, p_more: more });
  if (error) {
    if (/^(40|55P03|57014)/.test(error.code || '')) throw new DealError(409, 'TRY_AGAIN', 'Something else was happening with this sale. Try again in a moment.');
    throw Object.assign(new Error(`change_item_time: ${error.message}`), { code: error.code });
  }
  const zone = handoff.zoneOf(listing);
  const other = side === 'buyer' ? offer.seller_id : offer.buyer_id;
  if (done.error) throw refusal(done, { side, zone, name: done.error === 'OPEN' ? await firstOf(other) : null });
  if (!done.again) await tell(done, { what, zone, who: await firstOf(userId), to: other });
  return { offer: done.offer };
}

/** The other one hears it, once. Days by their name: "tomorrow" would be wrong in a notice that is read tomorrow. */
async function tell({ offer, title, time }, { what, zone, who, to }) {
  if (what === 'take_back') return;
  const now = words.at(Date.now(), zone);
  const hours = (window) => within(window, zone, now, false);
  const it = title || 'your item';
  const said = {
    suggest: { title: `${who} suggests another time`, body: `${hours(time)} for ${it}, instead of ${hours(offer.terms.window)}. Until you say yes, the old time stands.` },
    yes: { title: `New time for ${it}`, body: `${hours(time)}. ${who} said yes.` },
    no: { title: 'The old time stands', body: `${who} can’t make ${hours(time)}. It stays ${hours(offer.terms.window)} for ${it}.` },
  }[what];
  await sales.tellAbout(offer, to, { type: 'listing_offer_confirm', icon: '🕒', key: `listing-time:${offer.id}:${time.id}:${what}`, ...said });
}

module.exports = { view, change };
