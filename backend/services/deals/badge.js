'use strict';

/**
 * Where a deal stands, in one word: the only place that decides it (docs/product/deal-agent/17-founder-review.md, 1.4). Every page and row that shows a
 * bid, a discussion, an offer, a reservation, a receipt or a private match carries `badge: { key, label, tone }` from here, and no app makes one up. The
 * sentence beside it says what to do. What a search or an instruction does is no status of a deal and has none.
 *
 * The first that is true wins: attention, checking, canceled or ended, completed, paid, ready, booked, held, reserved, approval, sent, discussing.
 * A seller never reads one that sounds like "go ahead" before the money is there: "Ready for pickup" is for whoever receives the thing, near an hour that
 * was agreed, and only until it is paid.
 *
 * It says less rather than something untrue: money is "held" or "paid" only once the bank said so, and what can't be read is being checked. Where a card
 * is held, how it stands is phase 5's to say (services/marketplace/handover.js) and only read here.
 */

const words = require('./words');

const LOOKS = {
  discussing: ['Discussing', 'gray'], sent: ['Offer sent', 'gray'], approval: ['Ready for approval', 'blue'], reserved: ['Reserved · Payment needed', 'amber'], held: ['Card held', 'blue'], booked: ['Booked', 'green'], ready: ['Ready for pickup', 'blue'], paid: ['Paid', 'green'], completed: ['Completed', 'green'],
  checking: ['Checking payment', 'gray'], attention: ['Being looked at', 'amber'], canceled: ['Canceled', 'gray'], ended: ['Ended', 'gray'],
};
/** `cents`: what the bank holds. `way`: how it changes hands. `free`: nothing has to be paid. `line`: what stands under it, where money went back. */
function badge(key, { cents = null, way = null, free = false, line = null } = {}) {
  const [label, tone] = key === 'reserved' && free ? ['Reserved', 'blue'] : LOOKS[key];
  return { ...(line ? { line } : {}), key, label: key === 'held' && cents ? `${label} · ${words.dollars(cents)}` : key === 'ready' && way === 'delivery' ? 'Ready for delivery' : label, tone };
}

// ─── Work ──────────────────────────────────────────────────────────────────

const PAID_BACK = ['refunded_full', 'refunded', 'refund_pending'];
/** "Your $85 was given back." for whoever paid it, and the same fact for the other one. */
const BEING_GIVEN = (payer) => (payer ? 'Your money is being given back.' : 'The money is being given back to them.');
const backLine = (cents, payer, pending = false) => (cents > 0 ? `${payer ? 'Your' : 'The'} ${words.dollars(cents)} ${pending ? 'is being' : 'was'} given back${payer ? '' : ' to them'}.` : null);
/** A bid, or a yes to a posted price, for one of its two people. `reserved`: whether Pantopus keeps it for the poster now. `gig`: its status, its payment's and whether the poster confirmed the work. */
function forBid(gig, bid, { reader, outdated = false, reserved = false, now = Date.now() }) {
  const poster = reader === 'poster';
  if (['accepted', 'assigned'].includes(bid.status)) {
    if (gig.payment_status === 'disputed') return badge('attention');
    if (gig.status === 'cancelled') return badge('canceled');
    if (PAID_BACK.includes(gig.payment_status)) return badge('canceled', { line: backLine(Math.round(Number(bid.bid_amount) * 100), poster, gig.payment_status === 'refund_pending') });
    if (gig.status !== 'completed') return badge('booked');
    // Done, and the hold was let go without a charge: nobody paid for it.
    if (gig.payment_status === 'canceled') return badge('canceled');
    // Said to be done: it is the poster's to confirm, and until then it is what was booked.
    return badge(gig.owner_confirmed_at ? 'completed' : poster ? 'approval' : 'booked');
  }
  // They have begun to pay: nobody else can have it, and no money is held yet.
  if (bid.status === 'pending_payment') return badge('reserved');
  if (!['pending', 'countered'].includes(bid.status) || (bid.expires_at && Date.parse(bid.expires_at) <= now) || (gig.status && gig.status !== 'open')) return badge('ended');
  // Kept for the poster, who hasn't paid (./reserve.js): that is true before what the bid was sent for.
  if (reserved) return badge('reserved');
  // Whoever is asked: for a change, or whether it still counts after the task changed. The poster books by hand afterwards, so asking for a change is no offer
  // that is out; the helper's own bid is one.
  const helpers = bid.status === 'countered' || outdated;
  return badge(helpers === !poster ? 'approval' : poster ? 'discussing' : 'sent');
}
/** `badge` for a bid that goes out by itself: only on a task that says what it includes. Any other keeps today's labels. */
const onBid = (gig, bid, reader, { reserved = false } = {}) => (Array.isArray(gig?.requirements) ? { badge: forBid(gig, bid, { reader, reserved, outdated: require('./scope').isOutdated(gig, bid) }) } : {});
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

const REVERSED = { disputed: 'attention', cancelled: 'canceled', refunded: 'canceled' };
/**
 * An offer on a listing. `payment`: where the buyer's payment stands (listingOfferService.buyerCheckoutSummary, `state`). `hand`: what the handover says
 * (handover.view, `state`), and `open`: whether an agreed hour has come, by the database's own rule (handover.handoverFrom). `answer`: the other one suggests a
 * new time, and this one hasn't said yes or no. `underway`: money goes back, and the bank hasn't said that it is there; how much of it isn't said before. `waits`: Pantopus holds the buyer's card for
 * it by itself, later or in these seconds: there is nothing for them to do. `onSale: false`: it is kept for somebody else, so nobody can say yes now. The seller's word stays, as no money is there yet.
 */
function forOffer(offer, { reader, payment = null, hand = null, open = false, answer = false, underway = false, waits = false, outdated = false, free = false, onSale = true, now = Date.now() }) {
  const seller = reader === 'seller';
  const way = offer.terms?.handoff || null;
  if (hand === 'problem') return badge('attention');
  if (hand === 'checking' || offer.ending === 'charging') return badge('checking');
  const total = Math.round(Number(offer.amount) * 100);
  if (offer.reversal) return badge(REVERSED[offer.reversal] || 'completed', { line: offer.reversal !== 'refunded' ? null : underway ? BEING_GIVEN(!seller) : backLine(total, !seller) });
  if (hand === 'paid') return badge('paid');
  if (offer.status === 'completed') return badge('completed');
  // Whoever called it off, and why, isn't said here: a block reads as any other. Nobody did when the time ran out.
  if (offer.ending) return badge(offer.ending_note?.by === 'clock' ? 'ended' : 'canceled');
  if (offer.status === 'accepted') {
    if (payment === 'disputed') return badge('attention');
    // Nothing to pay: it is kept for them, and nothing confirms it before it is marked done. Too small for a card is paid all the same, by hand.
    if (free || payment === 'not_payable') return badge('reserved', { free: free || !(total > 0) });
    // The bank has ended the hold and nothing was charged: a yes without money again.
    if (hand === 'hold_ended') return badge('reserved');
    if (payment === 'authorized' && answer) return badge('approval');
    // Not once they have called it off, or didn't take it: the seller is asked whether they still have it, and nobody is on the way. Nor once the seller says they have it.
    if (payment === 'authorized') return open && !seller && hand !== 'asked' && !offer.handover?.handed_over_at ? badge('ready', { way }) : badge('held', { cents: total });
    if (['processing', 'unavailable'].includes(payment)) return badge('checking');
    return badge(payment === 'paid' ? 'paid' : 'reserved', { free: waits && !seller });
  }
  if (!['pending', 'countered'].includes(offer.status) || (offer.expires_at && Date.parse(offer.expires_at) <= now)) return badge('ended');
  // The seller's counter-offer can be accepted as it stands, and so can the buyer's offer. One that was corrected since waits for the buyer.
  const buyers = offer.status === 'countered' || outdated;
  return badge(buyers === !seller ? (onSale ? 'approval' : 'discussing') : outdated ? 'discussing' : 'sent');
}

/**
 * The same with what it needs read: only an accepted one has a payment, and only a held card a handover. `payment` and `held` spare a second reading
 * where the caller has them, and so does `waits` (spend/hold.js, pageLine). Never throws: unread, it is being checked.
 */
async function ofOffer(listing, offer, { reader, payment: said = undefined, held: hold = undefined, waits: waiting = undefined, now = Date.now() }) {
  const facts = require('./items/facts');
  const known = { reader, outdated: facts.isOutdated(listing, offer), free: Boolean(listing.is_free) || !(Number(offer.amount) > 0), onSale: require('./items/offers').isOnSale(listing), now };
  const handover = require('../marketplace/handover');
  try {
    if (offer.reversal === 'refunded') known.underway = await require('../marketplace/listingOfferService').isGoingBack(offer);
    if (offer.status !== 'accepted' && !offer.ending) return forOffer(offer, known);
    if (offer.ending) return forOffer(offer, { ...known, hand: handover.view(listing, offer, { reader, now })?.state || null });
    if (known.free) return forOffer(offer, known);
    const payment = said || (await require('../marketplace/listingOfferService').buyerCheckoutSummary({ offer, listing, buyerId: offer.buyer_id }))?.state || null;
    const held = payment === 'authorized' ? hold || await handover.heldFor(offer) : null;
    const hand = handover.view(listing, offer, { reader, held, now });
    const byItself = reader === 'buyer' && offer.sent_by_rule && !held && payment !== 'paid';
    const waits = byItself ? waiting ?? Boolean((await require('./spend/hold').pageLine(offer))?.waits) : false;
    return forOffer(offer, { ...known, payment, waits, hand: hand?.state || null, answer: hand?.time?.open?.mine === false,
      // Only where an hour was agreed: without one the handover time is the moment of the hold, and that is nobody's hour.
      open: Boolean(held && offer.terms?.window?.start) && Date.parse(handover.handoverFrom(offer, held)) <= now });
  } catch (err) {
    require('../../utils/logger').warn('deals.badge_unread', { offerId: offer.id, error: err.message });
    return badge('checking');
  }
}

// ─── A private match ───────────────────────────────────────────────────────

const DISPATCH = { needs_attention: 'attention', confirmed: 'completed', recorded: 'completed', cancelled: 'canceled', refunded: 'canceled', unfilled: 'ended' };
/** `state`: waiting, promised (a yes that waits for the payment) or taken. `status`: the pickup's own, which Dispatch keeps. */
function forPrivate(state, { owner, status = null, free = false }) {
  if (state === 'waiting') return badge(owner ? 'approval' : 'sent');
  if (state === 'promised') return badge(free ? 'booked' : 'reserved');
  if (state !== 'taken') return badge('ended');
  // Only who collects it can ask for another time, and then the owner's answer is what is missing.
  if (owner && status === 'changed') return badge('approval');
  return badge(DISPATCH[status] || 'booked');
}

/** The bank is being asked by Pantopus itself, and nobody is booked. */
const CHECKING = Object.freeze(badge('checking'));

module.exports = { CHECKING, badge, forBid, onBid, forReservation, forTalk, forOffer, ofOffer, forPrivate };
