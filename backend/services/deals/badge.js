'use strict';

/**
 * Where a deal stands, in one word: the only place that decides it (docs/product/deal-agent/17-founder-review.md, 1.4). Every page and row that shows a
 * bid, a discussion, an offer, a reservation, a receipt or a private match carries `badge: { key, label, tone }` from here, and no app makes one up. The
 * sentence beside it says what to do. What a search or an instruction does is no status of a deal and has none.
 *
 * It says less rather than something untrue: money is "held" or "paid" only once the bank said so, and what can't be read is being checked. Where a card
 * is held, how it stands is phase 5's to say (services/marketplace/handover.js) and only read here.
 */

const words = require('./words');

const LOOKS = {
  discussing: ['Discussing', 'gray'], approval: ['Ready for approval', 'blue'], reserved: ['Reserved · Payment needed', 'amber'], held: ['Card held', 'blue'], booked: ['Booked', 'green'], ready: ['Ready for pickup', 'blue'], paid: ['Paid', 'green'], completed: ['Completed', 'green'],
  checking: ['Checking payment', 'gray'], attention: ['Being looked at', 'amber'], canceled: ['Canceled', 'gray'], ended: ['Ended', 'gray'],
};
/** `cents`: what the bank holds. `way`: how it changes hands. */
function badge(key, { cents = null, way = null } = {}) {
  const [label, tone] = LOOKS[key];
  return { key, label: key === 'held' && cents ? `${label} · ${words.dollars(cents)}` : key === 'ready' && way === 'delivery' ? 'Ready for delivery' : label, tone };
}

// ─── Work ──────────────────────────────────────────────────────────────────

const PAID_BACK = ['refunded_full', 'refunded', 'refund_pending', 'canceled'];
/** A bid, or a yes to a posted price, for one of its two people. `gig`: its status, its payment's and whether the poster confirmed the work. */
function forBid(gig, bid, { reader, outdated = false, now = Date.now() }) {
  const poster = reader === 'poster';
  if (['accepted', 'assigned'].includes(bid.status)) {
    if (gig.payment_status === 'disputed') return badge('attention');
    if (gig.status === 'cancelled') return badge('canceled');
    if (gig.status !== 'completed') return badge('booked');
    if (PAID_BACK.includes(gig.payment_status)) return badge('ended');
    // Said to be done: it is the poster's to confirm, and until then it is what was booked.
    return badge(gig.owner_confirmed_at ? 'completed' : poster ? 'approval' : 'booked');
  }
  // They have begun to pay: nobody else can have it, and no money is held yet.
  if (bid.status === 'pending_payment') return badge('reserved');
  if (!['pending', 'countered'].includes(bid.status) || (bid.expires_at && Date.parse(bid.expires_at) <= now) || (gig.status && gig.status !== 'open')) return badge('ended');
  // Whoever is asked: for a change, or whether it still counts after the task changed.
  const helpers = bid.status === 'countered' || outdated;
  return badge(helpers === !poster ? 'approval' : 'discussing');
}
/** `badge` for a bid that goes out by itself: only on a task that says what it includes. Any other keeps today's labels. */
const onBid = (gig, bid, reader) => (Array.isArray(gig?.requirements) ? { badge: forBid(gig, bid, { reader, outdated: require('./scope').isOutdated(gig, bid) }) } : {});
/** A helper reserved for two hours. `state` as in the reservation's own answers: reserved, paying, booked or ended. */
const forReservation = (state) => badge({ booked: 'booked', ended: 'ended' }[state] || 'reserved');

// ─── A discussion ──────────────────────────────────────────────────────────

/** `turn`: whose answer is missing, 'you' or 'them'. `first`: this side makes a settled discussion binding. `next`: the badge of the bid or offer that came of it. */
function forTalk(state, { turn = null, first = false, next = null }) {
  if (next) return next;
  if (state === 'open') return badge(turn === 'you' ? 'approval' : 'discussing');
  if (state === 'agreed') return badge(first ? 'approval' : 'discussing');
  return badge('ended');
}

// ─── An item ───────────────────────────────────────────────────────────────

const REVERSED = { disputed: 'attention', cancelled: 'canceled', refunded: 'ended' };
/**
 * An offer on a listing. `payment`: where the buyer's payment stands (listingOfferService.buyerCheckoutSummary, `state`). `hand`: what the handover says
 * (handover.view, `state`), and `opens`: whether its time has come, by the database's own rule (handover.handoverFrom).
 */
function forOffer(offer, { reader, payment = null, hand = null, open = false, outdated = false, free = false, now = Date.now() }) {
  const seller = reader === 'seller';
  const way = offer.terms?.handoff || null;
  if (hand === 'problem') return badge('attention');
  if (hand === 'checking' || offer.ending === 'charging') return badge('checking');
  if (offer.reversal) return badge(REVERSED[offer.reversal] || 'completed');
  if (hand === 'paid') return badge('paid');
  if (offer.status === 'completed') return badge('completed');
  // Whoever ended it, and why, isn't said here: a block reads as any other end.
  if (offer.ending) return badge('canceled');
  if (offer.status === 'accepted') {
    if (payment === 'disputed') return badge('attention');
    // Nothing to pay: once it is promised it is arranged.
    if (free || payment === 'not_payable') return badge('booked');
    if (payment === 'authorized') return open ? badge('ready', { way }) : badge('held', { cents: Math.round(Number(offer.amount) * 100) });
    if (['processing', 'unavailable'].includes(payment)) return badge('checking');
    return badge(payment === 'paid' ? 'paid' : 'reserved');
  }
  if (!['pending', 'countered'].includes(offer.status) || (offer.expires_at && Date.parse(offer.expires_at) <= now)) return badge('ended');
  const buyers = offer.status === 'countered' || outdated;
  return badge(buyers === !seller ? 'approval' : 'discussing');
}

/**
 * The same with what it needs read: only an accepted one has a payment, and only a held card a handover. `payment` and `held` spare a second reading
 * where the caller has them. Never throws: unread, it is being checked.
 */
async function ofOffer(listing, offer, { reader, payment: said = undefined, held: hold = undefined, now = Date.now() }) {
  const facts = require('./items/facts');
  const known = { reader, outdated: facts.isOutdated(listing, offer), free: Boolean(listing.is_free) || !(Number(offer.amount) > 0), now };
  if (offer.status !== 'accepted' && !offer.ending) return forOffer(offer, known);
  const handover = require('../marketplace/handover');
  try {
    if (offer.ending) return forOffer(offer, { ...known, hand: handover.view(listing, offer, { reader, now })?.state || null });
    if (known.free) return forOffer(offer, known);
    const payment = said || (await require('../marketplace/listingOfferService').buyerCheckoutSummary({ offer, listing, buyerId: offer.buyer_id }))?.state || null;
    const held = payment === 'authorized' ? hold || await handover.heldFor(offer) : null;
    return forOffer(offer, { ...known, payment, hand: held ? handover.view(listing, offer, { reader, held, now })?.state || null : null, open: Boolean(held) && Date.parse(handover.handoverFrom(offer, held)) <= now });
  } catch (err) {
    require('../../utils/logger').warn('deals.badge_unread', { offerId: offer.id, error: err.message });
    return badge('checking');
  }
}

// ─── A private match ───────────────────────────────────────────────────────

const DISPATCH = { needs_attention: 'attention', confirmed: 'completed', recorded: 'completed', cancelled: 'canceled', refunded: 'ended', unfilled: 'ended' };
/** `state`: waiting, promised (a yes that waits for the payment) or taken. `status`: the pickup's own, which Dispatch keeps. */
function forPrivate(state, { owner, status = null, free = false }) {
  if (state === 'waiting') return badge(owner ? 'approval' : 'discussing');
  if (state === 'promised') return badge(free ? 'booked' : 'reserved');
  if (state !== 'taken') return badge('ended');
  return badge(DISPATCH[status] || 'booked');
}

module.exports = { badge, forBid, onBid, forReservation, forTalk, forOffer, ofOffer, forPrivate };
