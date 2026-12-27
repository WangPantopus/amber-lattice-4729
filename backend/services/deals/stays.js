'use strict';

/**
 * What goes on though everything Pantopus does by itself is paused (docs/product/deal-agent/09-commitment-contract.md, section 6; page 26 of the
 * design): promises somebody is counting on. Pausing never cancels one, so the question before it says so, with where to look. Read only.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { loadTaskPersonName } = require('../../utils/listingCreatorIdentity');
const { clip } = require('../ai/assistantKit');
const words = require('./words');
const accept = require('./accept');
const reserve = require('./reserve');
const store = require('./store');

// A list to scroll, with a way to each (17-founder-review.md, 83B).
const MOST = 50;
const first = (name) => String(name || 'Someone').split(/\s+/)[0];
/** `button`: what its way in is called, where there is one. */
const card = (tone, title, line, link, button = null) => ({ tone, title, line, link, button: link ? button : null });

async function gigsOf(ids) {
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('Gig').select('id, title').in('id', ids);
  if (error) throw new Error(`Tasks read failed: ${error.message}`);
  return new Map((data || []).map((gig) => [gig.id, clip(gig.title, 60)]));
}

/** The poster's own reservations that wait for their payment, for Needs you: [{ gig_id, bid_id, name, title, until, link }]. */
async function toPay(user, now = Date.now()) {
  if (!(await reserve.reserveOn(user))) return [];
  const { poster } = await reserve.standing(user.id, now);
  const live = poster.filter((claim) => claim.expires_at != null);
  const titles = await gigsOf(live.map((claim) => claim.subject_id));
  return Promise.all(live.map(async (claim) => ({ gig_id: claim.subject_id, bid_id: claim.bid_id, name: first(await loadTaskPersonName(claim.claimant_id, 'Someone')), title: titles.get(claim.subject_id) || 'your task', until: claim.reserved_until, link: `pantopus://gigs/${claim.subject_id}/bids` })));
}

/** Items that are held between two people: what this person promised, and what is kept for them. */
async function heldItems(user) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id, buyer_id, seller_id, accepted_until, amount, handover, sent_by_rule, rule_told, listing:listing_id!inner(id, title, status, user_id, is_free, listing_type)').eq('status', 'accepted').eq('listing.status', 'pending_pickup')
    .or(`buyer_id.eq.${user.id},seller_id.eq.${user.id}`).order('accepted_until', { ascending: true }).limit(MOST);
  if (error) throw new Error(`Accepted offers read failed: ${error.message}`);
  return data || [];
}

/** What Pantopus sent by itself for this person, and nobody has said yes to: the one thing here that a pause does take back (take_back_rule_offers). */
async function sentForThem(user) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id, amount, listing:listing_id!inner(id, title)').eq('buyer_id', user.id).not('sent_by_rule', 'is', null).in('status', ['pending', 'countered']).limit(MOST);
  if (error) throw new Error(`Sent offers read failed: ${error.message}`);
  return data || [];
}

/** "$230" while this buyer's own card is held for it, else null. Unread, it is named as reserved, which it is too. */
async function heldMoney(offer) {
  const checkout = await require('../marketplace/listingOfferService').buyerCheckoutSummary({ offer: { ...offer, listing_id: offer.listing.id, status: 'accepted' }, listing: offer.listing, buyerId: offer.buyer_id }).catch(() => null);
  return checkout?.state === 'authorized' ? words.dollars(Math.round(Number(offer.amount) * 100)) : null;
}

/** The cards after "… will pause": one for each thing that stays, the most pressing first. `takes`: one of the few that a pause does take back. */
async function cardsFor(user, now) {
  const [reserving, items] = await Promise.all([reserve.reserveOn(user), require('./switches').itemsOn(user)]);
  const [claims, yeses, held, hidden, sent] = await Promise.all([
    reserving ? reserve.standing(user.id, now.toMillis()) : { poster: [], helper: [] },
    store.mine(user.id).then((rows) => accept.standingYes(rows.filter((row) => row.config.role === 'helper').map((row) => row.id))),
    items ? heldItems(user) : [],
    items ? require('./items/private/find').promised(user) : [],
    items ? sentForThem(user) : [],
  ]);
  const titles = await gigsOf([...claims.poster, ...claims.helper].map((claim) => claim.subject_id));
  const until = (value) => words.near(words.at(value, now.zoneName), now);
  const out = [];
  // While it is being paid it has no end: the one it had may be over.
  for (const claim of claims.poster) {
    const [name, task, link] = [first(await loadTaskPersonName(claim.claimant_id, 'Someone')), titles.get(claim.subject_id) || 'Your task', `pantopus://gigs/${claim.subject_id}/bids`];
    out.push(claim.expires_at == null ? card('warn', `You’ve begun to pay ${name}`, `${task}. Pausing doesn’t cancel it. Open it to finish or cancel the payment.`, link, 'Finish or cancel')
      : card('warn', `${name} stays reserved until ${until(claim.reserved_until)}`, `${task}. Pausing doesn’t cancel it. Open it to pay or release it.`, link, 'Pay or release'));
  }
  for (const claim of claims.helper) {
    const task = titles.get(claim.subject_id) || 'A task';
    out.push(card('warn', claim.expires_at == null ? 'You stay reserved' : `You stay reserved until ${until(claim.reserved_until)}`, `${task}. ${claim.expires_at == null ? 'The poster is paying now.' : 'The poster is counting on you.'}`, `pantopus://gigs/${claim.subject_id}`, 'See the task'));
  }
  // Promised in public or as a private match: whoever counts on it counts on it the same.
  const sold = [...held.filter((offer) => offer.seller_id === user.id).map((offer) => ({ title: offer.listing.title, to: offer.buyer_id, link: `pantopus://listings/${offer.listing.id}/offers` })), ...hidden.filter((one) => one.sold)];
  const buyers = await Promise.all(sold.map((one) => (one.to ? loadTaskPersonName(one.to, 'a buyer').then(first) : 'a buyer')));
  sold.forEach((one, i) => out.push(card('warn', `Your ${words.lower(clip(one.title, 60))} is promised to ${buyers[i]}`, 'Pausing doesn’t cancel it. Open it to end it yourself.', one.link, 'See the sale')));
  for (const offer of held.filter((one) => one.buyer_id === user.id)) {
    const money = await heldMoney(offer);
    // Somebody looks at it, or the seller was asked: there is nothing to release by themself now.
    const { problem = null, cancel = null, handed_over_at: given = null, received_at: received = null } = offer.handover || {};
    const waits = problem && !problem.solved_at ? 'We’re looking at it. Your card stays held and isn’t charged meanwhile.' : cancel && !cancel.answer ? 'We asked the seller whether they still have it. We’ll release your card hold as soon as they say yes.' : given ? 'The seller says you have it. Confirm if that’s so, or tell us that something is wrong.' : received ? 'You said you have it, and your card wasn’t charged. Confirm once more, or tell us that something is wrong.' : null;
    if (money && waits) { out.push(card('warn', `${money} hold stays active`, `${clip(offer.listing.title, 60)}. ${waits}`, `pantopus://listings/${offer.listing.id}`, 'See the purchase')); continue; }
    // Only somebody who had let Pantopus hold their card for it expected that, and only until it had asked them.
    const mine = !money && offer.sent_by_rule && !offer.rule_told?.ask && !offer.rule_told?.changed && await require('./spend/hold').wasForCard(offer.sent_by_rule);
    out.push(money ? card('warn', `${money} hold stays active`, `${clip(offer.listing.title, 60)}. You can cancel it on its page, at no cost. You’re charged only when you confirm that you have it.`, `pantopus://listings/${offer.listing.id}`, 'See the purchase')
      : card('plain', `${clip(offer.listing.title, 60)} stays reserved for you until ${until(offer.accepted_until)}`, mine ? 'Pausing doesn’t cancel it, but I don’t hold your card for it any more. Open it to reserve it yourself, or to release it.' : 'Pausing doesn’t cancel it. Open it to release it yourself.', `pantopus://listings/${offer.listing.id}`, 'See the purchase'));
  }
  for (const offer of sent) out.push({ takes: true, ...card('plain', `Your ${words.dollars(Math.round(Number(offer.amount) * 100))} offer for ${clip(offer.listing.title, 60)} is taken back`, 'Pantopus sent it for you, and nobody has said yes yet. Offers you made yourself stay.', `pantopus://listings/${offer.listing.id}`, 'See the item') });
  for (const one of hidden.filter((item) => !item.sold)) out.push(card('plain', `${clip(one.title, 60)} stays yours to collect`, 'Pausing doesn’t cancel it. Open it to call it off yourself.', one.link, 'See the pickup'));
  const waiting = yeses.filter((bid) => bid.status !== 'accepted');
  for (const bid of waiting) out.push(card('plain', `Your yes to ${clip(bid.gig.title, 60)} stays`, 'It stands until the poster picks. Open it to withdraw it yourself.', `pantopus://gigs/${bid.gig_id}`, 'See the task'));
  return out;
}

module.exports = { cardsFor, toPay };
