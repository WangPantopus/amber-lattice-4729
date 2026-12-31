'use strict';

/**
 * A seller's offers in one list, by their own strategy (docs/product/deal-agent/07-items-contract.md, section 8). What they are left with after
 * fees, by when it is gone and who loads: rules alone put them in order, and say why. Only the seller ever reads this. A buyer learns
 * neither the minimum, nor the order, nor that there are others.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const stripeService = require('../../../stripe/stripeService');
const { hydrateListingCreatorIdentities, serializeTaskPerson } = require('../../../utils/listingCreatorIdentity');
const blockService = require('../../blockService');
const words = require('../words');
const facts = require('./facts');
const handoff = require('./handoff');
const offers = require('./offers');
const evidence = require('./evidence');
const badges = require('../badge');
const cards = require('../card');
const result = require('./result');

const STRATEGIES = ['fast', 'balanced', 'top'];
const FAR = Number.MAX_SAFE_INTEGER;

/** What an offer comes to for this seller: { total, net, end, inTime, loads }. Pure. */
function measure(offer, terms, rate) {
  const said = offers.termsOf(offer);
  // For the item itself: a delivery's price is for bringing it, and the seller's own prices are for the item.
  const net = offers.netFor(said, rate);
  const end = said.window ? Date.parse(said.window.end) : FAR;
  const by = terms?.by ? Date.parse(terms.by) : null;
  return {
    offer, said, net, end, reaches: !terms?.min_net_cents || net >= terms.min_net_cents,
    // Gone by the day they named. Without a time it can't be said to be.
    inTime: by == null || end <= by, loads: said.handoff === 'delivery' ? terms?.loading !== 'buyer' : !terms?.loading || terms.loading === 'seller' || said.loading === 'buyer',
  };
}

const cameFirst = (a, b) => Date.parse(a.offer.created_at) - Date.parse(b.offer.created_at) || (a.offer.id < b.offer.id ? -1 : 1);
const yesFirst = (key) => (a, b) => Number(b[key]) - Number(a[key]);
const ORDERS = {
  // Gone soonest, then the most money.
  fast: (a, b) => yesFirst('inTime')(a, b) || a.end - b.end || b.net - a.net || cameFirst(a, b),
  // In time and with the loading they asked for, then the most money, then sooner.
  balanced: (a, b) => yesFirst('inTime')(a, b) || yesFirst('loads')(a, b) || b.net - a.net || a.end - b.end || cameFirst(a, b),
  // The most money, as long as it is gone in time.
  top: (a, b) => yesFirst('inTime')(a, b) || b.net - a.net || a.end - b.end || cameFirst(a, b),
};
/** The offers in this seller's order, those that leave less than their minimum last. Pure. */
function rank(measured, strategy) {
  const order = ORDERS[strategy] || ORDERS.balanced;
  return [...measured].sort((a, b) => yesFirst('reaches')(a, b) || order(a, b));
}

/** "The $390 alternative is for Monday. You want the sofa gone by Friday." */
function whyLine(best, others, terms, { noun, zone, now }) {
  const more = others.filter((one) => one.net > best.net).sort((a, b) => b.net - a.net)[0];
  const day = (one) => (one.end === FAR ? null : offers.dayIn(words.at(one.said.window.start, zone), now));
  const by = terms.by && words.at(terms.by, zone);
  if (more) {
    const other = `The ${words.dollars(more.said.total_cents)} alternative ${day(more) ? `is for ${day(more)}` : 'has no day yet'}.`;
    if (!more.reaches) return null;
    if (!more.inTime && best.inTime && by) return `${other} You want the ${noun} gone by ${offers.dayIn(by, now)}.`;
    if (terms.strategy === 'fast' && best.end < more.end) return `${other} This one is gone sooner, as you asked.`;
    if (!more.loads && best.loads) return `The ${words.dollars(more.said.total_cents)} alternative ${more.said.loading === null && more.said.handoff !== 'delivery' ? 'leaves the loading open' : more.said.handoff === 'delivery' ? 'wants it delivered' : 'needs your help loading'}. You asked for a buyer who loads.`;
    return null;
  }
  const net = `It leaves you ${words.dollars(best.net)} after fees${best.said.delivery_cents ? ', the delivery aside' : ''}`;
  if (!others.length) return `${net}${terms.min_net_cents ? `, over your ${words.dollars(terms.min_net_cents)} minimum` : ''}.`;
  return `${net}, the most of your ${words.numberWord(others.length + 1).toLowerCase()} offers${best.inTime && by ? `, and it’s gone by ${offers.dayIn(by, now)}` : ''}.`;
}

/** "No offer has it gone by Friday yet. The $390 one is for Monday." */
function tooLate(best, terms, { noun, zone, now }) {
  const starts = best.said.window?.start;
  return `No offer has the ${noun} gone by ${offers.dayIn(words.at(terms.by, zone), now)} yet. The ${words.dollars(best.said.total_cents)} one ${starts ? `is for ${offers.dayIn(words.at(starts, zone), now)}` : 'names no day'}.`;
}

/** The one to accept, or why there is none: { best, why } or { best: null, none }. Pure. */
function pick(measured, terms, said) {
  const live = measured.filter((one) => one.current);
  const [best, ...others] = rank(live.filter((one) => one.reaches), terms.strategy);
  // The day it has to be gone by comes before the money: a later one is shown, and never recommended.
  if (best && !best.inTime) return { best: null, none: tooLate(best, terms, said) };
  if (best) return { best, why: whyLine(best, others, terms, said) };
  if (live.length) return { best: null, none: `Nothing reaches your ${words.dollars(terms.min_net_cents)} minimum after fees yet.` };
  return { best: null, none: measured.length ? 'You corrected something after these offers. They have to look at it first.' : null };
}

async function openOffers(listing) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('*').eq('listing_id', listing.id).in('status', offers.OPEN).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: true }).limit(200);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  const blocked = await Promise.all((data || []).map((offer) => blockService.isBlocked(listing.user_id, offer.buyer_id)));
  return (data || []).filter((_, i) => !blocked[i]);
}
/** Every open offer measured by this seller's terms, or by none. */
async function measured(listing, terms) {
  const [list, rate] = await Promise.all([openOffers(listing), stripeService.itemRate(listing.user_id)]);
  return list.map((offer) => ({ ...measure(offer, terms, rate), current: offer.status === 'pending' && !facts.isOutdated(listing, offer) }));
}

/** Whoever has it: the accepted offer, or the one it was sold by, first in the list. With where the payment stands, for the seller alone. */
async function winning(listing) {
  if (!['pending_pickup', 'sold'].includes(listing.status)) return [];
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('*').eq('listing_id', listing.id).eq('status', listing.status === 'sold' ? 'completed' : 'accepted').order('updated_at', { ascending: false }).limit(20);
  if (error) throw new Error(`Accepted offer read failed: ${error.message}`);
  // Sold by hand to somebody else since: an earlier sale's offer isn't this one's.
  const [won] = (data || []).filter((offer) => listing.status !== 'sold' || Date.parse(offer.completed_at) === Date.parse(listing.sold_at));
  return Promise.all([won].filter(Boolean).map(async (offer) => { const payment = await paymentOf(listing, offer); return { offer, said: offers.termsOf(offer), payment, badge: await badges.ofOffer(listing, offer, { reader: 'seller', payment: payment?.state }) }; }));
}
// Read late: that service reads this one too.
const sales = () => require('../../marketplace/listingOfferService');
async function paymentOf(listing, offer) {
  if (offer.status === 'completed') return offer.payment_evidence === 'confirmed' ? offers.paymentView({ state: { refunded: offer.reversal === 'refunded' && await sales().isGoingBack(offer).catch(() => false) ? 'refund_pending' : 'refunded', part_refunded: 'partially_refunded', disputed: 'disputed' }[offer.reversal] || 'paid' }) : null;
  if (offers.isFree(listing) || !offers.termsOf(offer).total_cents) return null;
  return offers.paymentView(await sales().buyerCheckoutSummary({ offer, listing, buyerId: offer.buyer_id }));
}

async function buyersOf(list) {
  const people = list.map((offer) => ({ user_id: offer.buyer_id }));
  await hydrateListingCreatorIdentities(people);
  return new Map(people.map((one, i) => [list[i].id, serializeTaskPerson(one.creator)]));
}

/** Which of these offers the seller's own instruction accepted (auto.js): it names the one it took. */
async function acceptedByRule(sellerId, offerIds) {
  if (!offerIds.length) return new Set();
  const { data, error } = await supabaseAdmin.from('AgentRule').select('config').eq('user_id', sellerId).eq('kind', 'deal').in('config->>accepted_offer', offerIds);
  if (error) { logger.warn('deals.accepted_by_unread', { error: error.message }); return new Set(); }
  return new Set(data.map((row) => row.config.accepted_offer));
}

/** What an offer shows first (../card.js): what the buyer pays, when, and whether it is all the seller asked for. What it leaves them stands in `money`. */
function cardOf(listing, { offer, said, reaches, inTime, loads }, { terms, now, why }) {
  const hours = said.window && offers.localWindow(said);
  const loading = { buyer: 'Buyer handles all loading', seller: 'You help load' }[said.loading] || null;
  const complete = !terms || offer.status !== 'pending' ? loading : !reaches ? 'Under your minimum' : !inTime ? 'Later than you want it gone' : loads ? cards.EVERYTHING : loading;
  return cards.ofThing(listing, { cents: said.total_cents, handoff: said.handoff, from: hours?.[0], to: hours?.[1], now, photo: result.picturesIn(listing)[0]?.url, difference: result.belowAsking(listing, said)?.line, complete, why });
}

/**
 * GET /api/listings/:id/inbox, for its seller. `deal`: their own instruction for this item, { id, state, revision, terms } or null; its order and its
 * reasons only count while it runs. `prices: false`: without what others sold for, where many are read at once (private/inbox.js).
 */
async function page(listing, { deal = null, on = true, at = new Date(), prices: withPrices = true } = {}) {
  const zone = handoff.zoneOf(listing);
  const now = words.at(at, zone);
  const terms = deal?.state === 'on' ? deal.terms : null;
  const [all, won] = await Promise.all([measured(listing, terms), winning(listing)]);
  // What is kept for somebody has nothing to accept now, so nothing is recommended.
  const onSale = offers.isOnSale(listing);
  const found = terms && onSale ? pick(all, terms, { noun: facts.nounOf(listing), zone, now }) : null;
  const waiting = all.filter((one) => one.offer.status === 'pending');
  const ranked = [...(terms ? rank(waiting, terms.strategy) : waiting.sort((a, b) => b.net - a.net || cameFirst(a, b))), ...all.filter((one) => one.offer.status !== 'pending')];
  ranked.unshift(...won);
  const [buyers, money, prices, byRule] = await Promise.all([
    buyersOf(ranked.map((one) => one.offer)), Promise.all(ranked.map((one) => offers.sellerMoney(listing.user_id, one.said.total_cents))),
    withPrices && evidence.about({ kind: facts.kindOf(listing), condition: listing.condition, point: handoff.shownPoint(listing), except: { listingId: listing.id, sellerId: listing.user_id } }, at.getTime()),
    acceptedByRule(listing.user_id, ranked.map((one) => one.offer).filter((offer) => ['accepted', 'completed'].includes(offer.status)).map((offer) => offer.id)),
  ]);
  const keptFor = !onSale && all.length ? await require('../../marketplace/tradeService').keptFor(listing) : null;
  const answered = ranked.filter((one) => one.offer.status === 'countered').length;
  const count = waiting.length;
  const why = found?.why || null;
  // Discussions on the item (section 9): beside the offer of the same buyer, or by themselves.
  const talking = await require('./talk/talks').forInbox(listing, at, { on });
  const offered = new Set(ranked.map((one) => one.offer.buyer_id));
  const proposals = on ? await require('./talk/talks').proposalsFor(listing, ranked.map((one) => one.offer), talking, at) : new Map();
  return {
    as_of: at.toISOString(), listing_id: listing.id, title: listing.title, status: listing.status, count_line: count || answered ? [count ? `${words.numberWord(count)} ${words.plural(count, 'offer')}` : null, answered ? `${count ? words.numberWord(answered).toLowerCase() : words.numberWord(answered)} you answered` : null].filter(Boolean).join(', ') : null, asking_line: listing.price ? `You ask ${words.dollars(Number(listing.price) * 100)}` : null,
    offers: ranked.map((one, i) => ({
      card: cardOf(listing, one, { terms, now, why: found?.best?.offer.id === one.offer.id ? why : null }), id: one.offer.id, status: one.offer.status, badge: one.badge || badges.forOffer(one.offer, { reader: 'seller', outdated: facts.isOutdated(listing, one.offer), onSale, now: at.getTime() }), buyer: buyers.get(one.offer.id) || null, message: one.offer.message || null, counter_cents: one.offer.status === 'countered' ? Math.round(Number(one.offer.counter_amount) * 100) : null, updated_at: one.offer.updated_at, expires_at: one.offer.expires_at,
      // Who said yes to it: the seller, or the one automatic yes they had allowed.
      accepted_by: ['accepted', 'completed'].includes(one.offer.status) ? (byRule.has(one.offer.id) ? 'pantopus' : 'you') : null,
      // Until when the item is held for them, once it was accepted.
      accepted_until: one.offer.status === 'accepted' ? one.offer.accepted_until : null, held_line: one.offer.status === 'accepted' && one.offer.accepted_until && !(one.payment?.state === 'authorized' && Date.parse(one.offer.accepted_until) <= at.getTime()) ? `It’s held for them until ${words.near(words.at(one.offer.accepted_until, zone), now)}.` : null,
      ...offers.view(listing, one.offer, { reader: 'seller', at, money: money[i], why: found?.best?.offer.id === one.offer.id ? why : null, payment: one.payment || null, keptFor }),
      talk: talking.get(one.offer.buyer_id) || null, propose: proposals.get(one.offer.id) || null,
      note_line: !terms || one.offer.status !== 'pending' ? null : !one.reaches ? `Under your ${words.dollars(terms.min_net_cents)} minimum${one.offer.terms?.delivery_cents ? ' for the item, the delivery aside' : ' after fees'}.` : !one.inTime ? 'Later than you want it gone.' : null,
    })),
    talks: [...talking].filter(([buyerId, one]) => !offered.has(buyerId) && ['open', 'agreed'].includes(one.state)).map(([, one]) => one),
    recommendation: found?.best ? { offer_id: found.best.offer.id, title: 'Why I’d accept', line: why } : null, no_pick: found && !found.best ? found.none : null, deal: deal && { id: deal.id, state: deal.state, revision: deal.revision }, evidence: prices || null,
    empty: ranked.length || talking.size ? null : { title: 'No offers yet', line: 'You’ll get a notification when someone makes one.' },
  };
}

module.exports = { STRATEGIES, paymentOf, page, measure, measured, rank, pick, openOffers };
