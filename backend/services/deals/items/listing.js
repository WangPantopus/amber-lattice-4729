'use strict';

/**
 * The facts and the handoff of a listing: saved by its seller, read by everyone who may see it (docs/product/deal-agent/07-items-contract.md,
 * sections 3 to 5). With the switch off nothing is read or written here, and a listing is what it is today.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const blockService = require('../../blockService');
const { isUuid } = require('../../ai/assistantKit');
const words = require('../words');
const places = require('../places');
const facts = require('./facts');
const handoff = require('./handoff');
const offers = require('./offers');
const questions = require('./questions');
const { DealError, itemsOn } = require('../switches');

const notFound = () => new DealError(404, 'LISTING_NOT_FOUND', 'Listing not found');

async function read(listingId) {
  if (!isUuid(listingId)) throw notFound();
  const { data, error } = await supabaseAdmin.from('Listing').select('*').eq('id', listingId).maybeSingle();
  if (error) throw new Error(`Listing read failed: ${error.message}`);
  if (!data) throw notFound();
  return data;
}
/** An item this person may see, as the listing's own page decides it: nobody else's draft, and no blocks either way. */
async function readFor(userId, listingId) {
  const listing = await read(listingId);
  if (listing.user_id === userId) return listing;
  if (listing.status === 'draft' || await blockService.isBlocked(listing.user_id, userId)) throw notFound();
  return listing;
}
async function mine(userId, listingId) {
  const listing = await read(listingId);
  if (listing.user_id !== userId) throw new DealError(403, 'NOT_YOURS', 'You can only change your own listings.');
  return listing;
}
const homeOf = (userId) => (userId ? places.homeOf(userId).catch(() => null) : null);
const zoneFor = async (userId) => (await homeOf(userId))?.zone || require('../../ai/chatContext').userTimeZone(userId);

// ─── Saving ────────────────────────────────────────────────────────────────

/** The columns for what a seller said, or {} without the switch. `row`: the listing as it is being saved; `before`: as it was. */
async function fieldsFor(user, { item, handoff: way }, { row, before = null, via = 'listing' }) {
  if (!(await itemsOn(user))) return {};
  const out = {};
  if (item !== undefined) out.item_facts = item === null ? null : facts.clean(item, { category: row.category, before: before?.item_facts, via });
  // Moved to another category: what was confirmed about a sofa says nothing about a lamp.
  else if (before?.item_facts && before.category !== row.category && !facts.kindFits(before.item_facts.kind, row.category)) out.item_facts = null;
  if (way !== undefined) {
    out.handoff = handoff.clean(way, { listing: row, zone: await zoneFor(user.id), free: offers.isFree(row) });
    // What browse and the older screens show stays true.
    out.delivery_available = Boolean(out.handoff?.delivery);
  } else if (before?.handoff?.delivery?.price_cents && offers.isFree(row)) {
    // Free from now on: so is bringing it.
    out.handoff = { ...before.handoff, delivery: { ...before.handoff.delivery, price_cents: 0 } };
  }
  return out;
}

/** After a listing changed: everyone whose offer rests on something that isn't so any more hears of it, once for each change. */
async function tellAffected(user, before, after) {
  if (!after?.facts_version || after.facts_version === before.facts_version || !(await itemsOn(user))) return 0;
  const { data, error } = await supabaseAdmin.from('ListingOffer').select('id, buyer_id, status, facts_version').eq('listing_id', after.id).in('status', ['pending', 'countered', 'accepted']);
  if (error) throw new Error(`Offers read failed: ${error.message}`);
  // An offer that only names a price, from an app that knows no facts, was made on the item as it was: it is told of the correction all the same,
  // and stands, because that app has no way to look at it again and keep it.
  const knew = (offer) => ({ ...offer, facts_version: offer.facts_version ?? before.facts_version ?? 1 });
  const affected = (data || []).filter((offer) => facts.isOutdated(after, knew(offer)) && !facts.isOutdated(before, knew(offer)));
  const { createNotification } = require('../../notificationService');
  await Promise.all(affected.map((offer) => {
    const [first] = facts.changesSince(after, knew(offer).facts_version).filter((one) => one.review);
    return createNotification({
      userId: offer.buyer_id, type: 'listing_offer_review', icon: '🔎', title: `Look at your offer again: ${after.title}`, body: `The seller corrected something. ${first.line}. ${offer.facts_version == null ? 'You can withdraw your offer.' : 'Keep your offer or withdraw it.'}`,
      link: `/listing/${after.id}`, metadata: { listingId: after.id, offerId: offer.id }, idempotencyKey: `offer-review:${offer.id}:${after.facts_version}`,
    });
  }));
  return affected.length;
}
/** For a route that has already saved: offers that rest on something else, and questions the listing answers now. A failure is logged, never answered. */
async function changed(user, before, after) {
  try {
    await tellAffected(user, before, after);
    if (after?.item_facts && after.facts_version !== before.facts_version && await itemsOn(user)) await questions.settle(after, before);
  } catch (err) {
    logger.warn('items.affected_not_told', { listingId: after?.id, error: err.message });
  }
}

/** PUT /api/listings/:id/item. `facts_version`: as it was read; another one now is refused, so two devices can't undo each other. */
async function save(user, listingId, { kind, facts: given, handoff: way, facts_version: version }, { via = 'listing' } = {}) {
  const before = await mine(user.id, listingId);
  if (version != null && version !== before.facts_version) throw offers.changedSince(before, version);
  const item = kind === undefined && given === undefined ? undefined : { kind, facts: given };
  const fields = await fieldsFor(user, { item, handoff: way }, { row: before, before, via });
  const after = await write(before, fields);
  await changed(user, before, after);
  return block(after, { userId: user.id, home: null });
}
async function write(before, fields) {
  if (!Object.keys(fields).length) return before;
  const { data, error } = await supabaseAdmin.from('Listing').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', before.id).eq('facts_version', before.facts_version).select('*').maybeSingle();
  if (error) throw new Error(`Listing save failed: ${error.message}`);
  if (!data) throw offers.changedSince(await read(before.id), before.facts_version);
  return data;
}

// ─── Reading ───────────────────────────────────────────────────────────────

/** What a listing says about itself, for one reader. `asked`: Map(key → what this reader asked and heard), only their own. */
function block(listing, { userId = null, home = null, asked = null } = {}) {
  const kind = facts.kindOf(listing);
  const own = Boolean(userId) && listing.user_id === userId;
  const forSale = listing.status === 'active' && !listing.is_wanted && listing.listing_type !== 'wanted_request';
  return {
    facts_version: listing.facts_version ?? 1, kind, kind_label: kind ? facts.KINDS[kind].label : null, facts: facts.rows(listing), facts_note: facts.rows(listing).length ? 'Confirmed by the seller.' : null,
    // What nobody has said: the seller can add it, anyone else can ask once for everyone (section 6).
    missing: facts.missing(listing).map((fact) => ({ key: fact.key, label: fact.label, question: fact.question, asked: asked?.get(fact.key)?.state || null, heard: asked?.get(fact.key)?.line || null })),
    can_ask: !own && forSale && Boolean(userId) && facts.missing(listing).length > 0,
    // When somebody is at home and where, together, are for people who signed in: a page that anybody can open says that it can be picked up, not when.
    handoff: userId ? handoff.view(listing, { home: own ? null : home }) : null,
    handoff_note: !userId && listing.handoff ? 'Sign in to see when it can be picked up or delivered.' : null,
    can_offer: !own && forSale && Boolean(userId),
  };
}
/** The block for a listing's own page, or {} without the switch: today's answer then, to the letter. */
async function onPage(listing, user) {
  if (!(await itemsOn(user || null))) return {};
  return { item: await blockFor(listing, user?.id || null) };
}
async function blockFor(listing, userId) {
  const other = Boolean(userId) && listing.user_id !== userId;
  const [home, asked] = await Promise.all([other && listing.handoff?.delivery ? homeOf(userId) : null, other && listing.item_facts ? questions.mineFor(userId, [listing.id]) : new Map()]);
  return block(listing, { userId, home, asked: asked.get(listing.id) });
}

// ─── A buyer's form ────────────────────────────────────────────────────────

/** The same refusal as an offer's own, before somebody fills in a form for nothing. */
function takesOffers(listing) {
  const refused = require('../../marketplace/listingOfferService').offerRefusal(listing, null);
  if (refused) throw new DealError(refused.status, refused.code, refused.message);
}

/** GET /api/listings/:id/offer-form: what can be chosen, with the seller's own hours for the next days, and where it starts. */
async function form(user, listingId, at = new Date()) {
  const [listing, home] = [await readFor(user.id, listingId), await homeOf(user.id)];
  if (listing.user_id === user.id) throw new DealError(400, 'OWN_LISTING', 'This is your own listing.');
  takesOffers(listing);
  const price = Math.round(Number(listing.price || 0) * 100);
  const { ways, loading, time_zone: zone } = offers.choices(listing, { reader: 'buyer', at, home });
  return {
    listing_id: listing.id, title: listing.title, facts_version: listing.facts_version, free: offers.isFree(listing), asking_cents: offers.isFree(listing) ? 0 : price || null, asking_line: offers.isFree(listing) ? 'Free' : price ? `They ask ${words.dollars(price)}.` : 'They haven’t named a price.',
    ways, loading,
    expires: { most_hours: offers.OPEN_MS / handoff.HOUR_MS, line: 'An offer is open for two days at most.' }, time_zone: zone,
    terms: { facts_version: listing.facts_version, item_cents: price, handoff: ways.find((way) => way.enabled)?.handoff || 'pickup', starts_at: null, ends_at: null, loading: listing.handoff?.loading || null, expires_at: null },
  };
}

/** The offer a buyer is about to send, checked against the item as it is now. */
async function built(user, listing, given, now = Date.now()) {
  const wanted = offers.read(given);
  return offers.build(listing, wanted, { home: wanted.handoff === 'delivery' ? await homeOf(user.id) : null, now });
}
/** POST /api/listings/:id/offer-preview */
async function preview(user, listingId, given, at = new Date()) {
  const listing = await readFor(user.id, listingId);
  takesOffers(listing);
  return offers.review(listing, await built(user, listing, given, at.getTime()), { at });
}

/** Offers of one listing with what each says, for one of its two people: Map(offer id → view). `why`: Map of the seller's own reasons. */
async function viewsOf(listing, list, { reader, at = new Date(), why = null }) {
  const inbox = require('./inbox');
  const payments = reader === 'seller' ? await Promise.all(list.map((offer) => (['accepted', 'completed'].includes(offer.status) ? inbox.paymentOf(listing, offer) : null))) : [];
  const money = reader === 'seller' ? await Promise.all(list.map((offer) => offers.sellerMoney(listing.user_id, offers.termsOf(offer).total_cents))) : [];
  const keptFor = reader === 'seller' && !offers.isOnSale(listing) && list.some((offer) => offers.OPEN.includes(offer.status)) ? await require('../../marketplace/tradeService').keptFor(listing) : null;
  return new Map(list.map((offer, i) => [offer.id, offers.view(listing, offer, { reader, at, money: money[i] || null, why: why?.get(offer.id) || null, payment: payments[i] || null, keptFor })]));
}

module.exports = { read, readFor, mine, homeOf, fieldsFor, write, changed, save, block, blockFor, onPage, form, built, preview, viewsOf };
