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

const MOST = 6;
const first = (name) => String(name || 'Someone').split(/\s+/)[0];
const card = (tone, title, line, link) => ({ tone, title, line, link });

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
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id, buyer_id, seller_id, accepted_until, amount, handover, listing:listing_id!inner(id, title, status, user_id, is_free, listing_type)').eq('status', 'accepted').eq('listing.status', 'pending_pickup')
    .or(`buyer_id.eq.${user.id},seller_id.eq.${user.id}`).order('accepted_until', { ascending: true }).limit(MOST);
  if (error) throw new Error(`Accepted offers read failed: ${error.message}`);
  return data || [];
}

/** "$230" while this buyer's own card is held for it, else null. Unread, it is named as reserved, which it is too. */
async function heldMoney(offer) {
  const checkout = await require('../marketplace/listingOfferService').buyerCheckoutSummary({ offer: { ...offer, listing_id: offer.listing.id, status: 'accepted' }, listing: offer.listing, buyerId: offer.buyer_id }).catch(() => null);
  return checkout?.state === 'authorized' ? words.dollars(Math.round(Number(offer.amount) * 100)) : null;
}

/** The cards after "… will pause": one for each thing that stays, the most pressing first. */
async function cardsFor(user, now) {
  const [reserving, items] = await Promise.all([reserve.reserveOn(user), require('./switches').itemsOn(user)]);
  const [claims, yeses, held, hidden] = await Promise.all([
    reserving ? reserve.standing(user.id, now.toMillis()) : { poster: [], helper: [] },
    store.mine(user.id).then((rows) => accept.standingYes(rows.filter((row) => row.config.role === 'helper').map((row) => row.id))),
    items ? heldItems(user) : [],
    items ? require('./items/private/find').promised(user) : [],
  ]);
  const titles = await gigsOf([...claims.poster, ...claims.helper].map((claim) => claim.subject_id));
  const until = (value) => words.near(words.at(value, now.zoneName), now);
  const out = [];
  for (const claim of claims.poster) out.push(card('warn', `${first(await loadTaskPersonName(claim.claimant_id, 'Someone'))} stays reserved until ${until(claim.reserved_until)}`, `${titles.get(claim.subject_id) || 'Your task'}. Pausing won’t cancel it. Pay, or cancel it yourself.`, `pantopus://gigs/${claim.subject_id}/bids`));
  for (const claim of claims.helper) out.push(card('warn', `You stay reserved until ${until(claim.reserved_until)}`, `${titles.get(claim.subject_id) || 'A task'}. The poster is counting on you.`, `pantopus://gigs/${claim.subject_id}`));
  // Promised in public or as a private match: whoever counts on it counts on it the same.
  const sold = [...held.filter((offer) => offer.seller_id === user.id).map((offer) => ({ title: offer.listing.title, link: `pantopus://listings/${offer.listing.id}/offers` })), ...hidden.filter((one) => one.sold)];
  if (sold.length) out.push(card('warn', `${words.numberWord(sold.length)} ${words.plural(sold.length, 'agreement needs', 'agreements need')} attention`, `${sold.length === 1 ? `Your ${words.lower(clip(sold[0].title, 60))} is` : `${words.numberWord(sold.length)} of your items are`} promised to a buyer. Pausing won’t cancel ${sold.length === 1 ? 'that agreement' : 'those'}.`, sold.length === 1 ? sold[0].link : null));
  for (const offer of held.filter((one) => one.buyer_id === user.id)) {
    const money = await heldMoney(offer);
    // Somebody looks at it, or the seller was asked: there is nothing to release by themself now.
    const { problem = null, cancel = null } = offer.handover || {};
    const waits = problem && !problem.solved_at ? 'We’re looking at it. Your card stays held and isn’t charged meanwhile.' : cancel && !cancel.answer ? 'We asked the seller whether they still have it. We’ll release your card hold as soon as they say yes.' : null;
    if (money && waits) { out.push(card('warn', `${money} hold stays active`, `${clip(offer.listing.title, 60)}. ${waits}`, `pantopus://listings/${offer.listing.id}`)); continue; }
    out.push(money ? card('warn', `${money} hold stays active`, `${clip(offer.listing.title, 60)}. Release the reservation yourself to free your card, at no cost. You’re charged only when you confirm that you have it.`, `pantopus://listings/${offer.listing.id}`)
      : card('plain', `${clip(offer.listing.title, 60)} stays reserved for you until ${until(offer.accepted_until)}`, 'Release the reservation yourself if you don’t want it any more.', `pantopus://listings/${offer.listing.id}`));
  }
  for (const one of hidden.filter((item) => !item.sold)) out.push(card('plain', `${clip(one.title, 60)} stays yours to collect`, 'Pausing won’t cancel it. Call it off yourself if you don’t want it any more.', one.link));
  const waiting = yeses.filter((bid) => bid.status !== 'accepted');
  if (waiting.length) out.push(card('plain', `${words.numberWord(waiting.length)} ${words.plural(waiting.length, 'yes stays', 'yeses stay')}`, waiting.length === 1 ? `Your yes to ${clip(waiting[0].gig.title, 60)} stands until the poster picks. Withdraw it yourself if you need to.` : 'They stand until the posters pick. Withdraw them yourself if you need to.', waiting.length === 1 ? `pantopus://gigs/${waiting[0].gig_id}` : null));
  return out.slice(0, MOST);
}

module.exports = { cardsFor, toPay };
