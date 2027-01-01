'use strict';

/**
 * An item that is held for a buyer, as both read it (docs/product/deal-agent/09-commitment-contract.md, section 5): their accepted offer keeps it for
 * a week or until a day after the agreed time, whichever is first, whoever said the yes. Nothing new is stored: the end is the offer's own, and the buyer can let it go for free until something
 * was charged. And the buyer's own limit, asked once more before they say yes to a counter-offer.
 * With a card held, how it is handed over and what became of it stand beside it (services/marketplace/handover.js).
 */

const dealStore = require('../store');
const words = require('../words');
const { DealError } = require('../switches');
const { kindMeant } = require('../../../config/itemFacts');
const handoff = require('./handoff');
const offers = require('./offers');

// What a seller reads until the money is there, on every page: never anything that sounds like "go ahead" (17-founder-review.md, 1.4).
const HELD_LINE = 'Not paid yet. Their card is held, and you’re paid when they confirm that they have it. Don’t hand it over until this page says Paid.';
const CHECKING_LINE = 'Checking payment. Don’t hand it over yet.';

/** `state`: where the payment stands, from the buyer's checkout. `heldAt`: since when their card is held. `name`: the buyer's first name, for either of them. `byItself`: what Pantopus does about the card, { waits, asking, line, change_hours } (spend/hold.js, pageLine). Null when nothing is held for them. */
function view(listing, offer, { reader, state = null, name = null, heldAt = null, byItself = null, now: ms = Date.now() }) {
  // Sold for cash, or put away: the offer still reads accepted, and nothing is held any more.
  if (offer.status !== 'accepted' || !offer.accepted_until || listing.status !== 'pending_pickup') return null;
  const zone = handoff.zoneOf(listing);
  const now = words.at(ms, zone);
  const held = state === 'authorized';
  // With a card held it stays until a day after the agreed time or after the hold, whichever is later (end_item_offer). Past that nobody names a day.
  const agreed = held && offer.terms?.window?.end ? Math.max(Date.parse(offer.terms.window.end), Date.parse(heldAt || 0) || 0) + 24 * 60 * 60 * 1000 : 0;
  const end = Math.max(Date.parse(offer.accepted_until), agreed);
  const ends = agreed === end ? new Date(end).toISOString() : offer.accepted_until;
  const until = words.near(words.at(end, zone), now);
  const over = held && end <= ms;
  const price = words.dollars(offers.termsOf(offer).total_cents);
  const free = !offers.termsOf(offer).total_cents;
  // The bank hasn't answered, or nobody can say: then neither "held" nor "not paid" is true.
  const checking = !held && ['processing', 'unavailable', 'paid'].includes(state);
  // Too small for a card: no hold can come, so nobody is told to wait for one.
  const byHand = !free && state === 'not_payable';
  // Whoever brings it sets off; whoever is visited gets it ready.
  const seller = held ? HELD_LINE : checking ? CHECKING_LINE : free ? 'It’s kept for them until then.' : byHand ? 'It’s too small to pay by card. Agree with them on cash or another way.' : `Not paid yet. ${offer.terms?.handoff === 'pickup' ? 'Don’t get it ready' : 'Don’t set off'} before this page says Card held.`;
  // They mean the agreed time, while that is ahead, and the end of the reservation after it.
  const starts = Date.parse(offer.terms?.window?.start);
  const before = starts > ms && starts < Date.parse(offer.accepted_until) ? words.near(words.at(starts, zone), now) : until;
  if (reader === 'seller') return { state: held ? 'held' : checking ? 'checking' : 'reserved', until: ends, title: `Reserved for ${name || 'the buyer'}${over ? '' : ` until ${until}`}`, line: seller };
  return {
    state: held ? 'held' : checking ? 'checking' : 'reserved', until: ends, title: free ? `${listing.title} · reserved` : `${listing.title} · ${price} reserved`,
    lead: held ? 'You can cancel until you confirm that you have it' : checking ? 'Checking payment' : `Cancel free until ${until}`, line: held ? `${price} is held on your card. You haven’t been charged.` : checking ? 'This page changes by itself as soon as we know.' : free ? 'There’s nothing to pay.' : byHand ? 'It’s too small to pay by card. Agree with the seller on cash or another way.' : byItself?.asking ? byItself.line : 'Nothing is held on your card.',
    what_happens: checking ? null : held ? { title: 'What happens next', line: 'You’re charged when you confirm that you have it, never because time passed.' } : { title: `What happens ${/^\d|^noon|^midnight/.test(until) ? `at ${until}` : until}`, line: 'The seller can sell it to someone else. Nothing is charged.' },
    // The one step that is missing (58A). Any other way to pay is a quiet row, and says what is missing then. None while Pantopus asks the bank for it: whoever pays from an older page then is
    // refused (routes/pays.js, assertNotBeingHeld).
    pay: held || checking || free || byHand || byItself?.asking ? null : {
      title: byItself?.waits ? 'Reserved' : 'Reserved · Payment needed', line: byItself?.waits ? `You can also hold it on your card yourself, before ${before}.` : `Hold it on your card before ${before}.`, button: `Hold ${price} on my card`, note: 'You’re charged only when you confirm that you have it.',
      other: { label: 'Other ways to pay', line: 'You can agree on cash or another way with the seller in Messages. Then there’s no card hold and no code, and Pantopus can’t help if something is wrong.' },
    },
    cancel: checking ? null : { label: 'Release reservation' },
    // Only while it waits for their hours: the way to others, right under the line that says so.
    change_hours: byItself?.waits && !held && !checking ? byItself.change_hours : null,
    // Read before the hold: without an hour nobody knows whether they have met already.
    before_hold: byItself && !held && !checking ? byItself.line : !held && !checking && !free && !byHand && !offer.terms?.window?.start ? 'No time is agreed yet. If you cancel, we first ask the seller whether they still have it. That can take a day.' : null, others_see: { title: 'What the seller sees', line: `Reserved for ${name || 'you'}${over ? '' : ` until ${until}`}. ${seller}` },
  };
}

/** A yes to a counter-offer over what this buyer said they'd pay for such a thing asks once more. Throws 409 OVER_LIMIT. */
async function assertUnderLimit(user, listing, offer) {
  if (offer.buyer_id !== user.id || offer.status !== 'countered') return;
  const total = Math.round(Number(offer.counter_amount) * 100);
  const kind = listing.item_facts?.kind || kindMeant(listing.title);
  const goal = (await dealStore.mine(user.id)).find((row) => row.enabled && !dealStore.isOver(row) && row.config.role === 'buyer' && row.config.limit_cents && row.config.kind && row.config.kind === kind && row.config.limit_cents < total);
  if (goal) throw new DealError(409, 'OVER_LIMIT', `That’s ${words.dollars(total)}, over the ${words.dollars(goal.config.limit_cents)} you said you’d pay.`, { limit_cents: goal.config.limit_cents, total_cents: total });
}

module.exports = { HELD_LINE, CHECKING_LINE, view, assertUnderLimit };
