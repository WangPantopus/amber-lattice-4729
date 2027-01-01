'use strict';

/**
 * One inbox for a seller (docs/product/deal-agent/08-private-matches-contract.md, section 5): the offers on their public listings and on what only
 * people it fits can see, side by side and in the same words. It only reads. Each answer goes to the service that owns the offer, at the
 * address it always had: the listing's offers, or Dispatch, which books the pickup, holds the card and opens the address by its own rules.
 * A private offer comes from "someone with a verified home" until its pickup is booked; its owner never learns who else looked.
 */

const supabaseAdmin = require('../../../../config/supabaseAdmin');
const people = require('../../../dispatch/goods/people');
const goodsViews = require('../../../dispatch/goods/views');
const goodsItems = require('../../../dispatch/goods/items');
const { isPaid } = require('../../../dispatch/goods/policy');
const store = require('../../../dispatch/store');
const words = require('../../words');
const badges = require('../../badge');
const cards = require('../../card');
// Lazily: it reads this file as well.
const asItem = (row) => require('./find').asItem(row);
const dealStore = require('../../store');
const offers = require('../offers');
const inbox = require('../inbox');
const handoff = require('../handoff');
const talks = require('../talk/talks');
const { itemDealsOn, DealError } = require('../../switches');
const { link, ref } = require('./find');
const result = require('../result');

const MODES = ['item_sale', 'item_free'];
const WAITING = ['routing', 'offers_ready'];
const PROMISED = ['scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];
const LISTINGS = 100;
const OPENED = 20;
const AT_ONCE = 5;
const LABEL = { public: 'Public listing', private: 'Private match' };
const PAYMENT = {
  none: 'Not paid yet. Don’t set off before this page says that the card is held.', pending: 'Not paid yet. Don’t set off before this page says that the card is held.', authorized: 'The card is held. It’s charged when the pickup is confirmed.', capture_pending: 'The payment is going through.', captured: 'Paid.',
  released: 'The card isn’t held any more. Don’t hand it over.', refunded: 'The payment was given back.', refunded_part: 'Part of the payment was given back.', disputed: 'The payment is disputed.', frozen: 'The payment waits until the problem is settled.',
};
/** The automatic yes only ever answers offers on a public listing (../auto.js), so whoever said yes to a private one is its owner. */
const YES_BY = 'you';
const zoneOf = (row) => row.scope_packet?.tz || people.FALLBACK_ZONE;
const priceLine = (cents, free) => (free ? 'Free' : cents ? `You ask ${words.dollars(cents)}` : null);

// ─── A private thing's offers ──────────────────────────────────────────────

const write = (method, path, body = {}) => ({ method, path, body });
const base = (row) => `/api/dispatch/goods/${row.id}/offers`;

/**
 * One private offer in the shape of a public one, for the thing's owner. `view`: Dispatch's own reading of it (views.offerForOwner). While another one was
 * said yes to it can't be accepted, so no decision is missing and it has no badge.
 */
function offerView(row, invite, view, now) {
  const window = invite.proposed_window;
  const free = !isPaid(row.route_mode);
  const total = free ? 0 : Number(view.amount_cents) || 0;
  const terms = { total_cents: total, item_cents: total, delivery_cents: 0, handoff: 'pickup', window: window?.start_at ? { start: window.start_at, end: window.end_at, zone: zoneOf(row) } : null, loading: null };
  const at = offers.localWindow(terms);
  const waiting = view.state === 'waiting';
  const price = words.dollars(total);
  const until = words.at(waiting ? invite.expires_at : view.pay_by || invite.expires_at, zoneOf(row));
  return {
    card: cards.ofThing(asItem(row), { cents: total, handoff: 'pickup', from: at?.[0], to: at?.[1], now }), id: invite.id, audience: 'private', status: waiting ? 'pending' : 'accepted', badge: waiting && !view.can.approve ? null : badges.forPrivate(waiting ? 'waiting' : 'promised', { owner: true, free }), accepted_by: waiting ? null : YES_BY, buyer: null, who_line: `Someone with a verified home${view.from.distance_text ? ` · ${view.from.distance_text}` : ''}`, message: null, counter_cents: null, accepted_until: null, held_line: null, updated_at: view.made_at,
    title: offers.sellerTitle(terms, now), total_cents: total, terms, facts_version: null, terms_key: null,
    rows: [{ label: 'Payment total', value: free ? 'Free' : price, strong: true }, { label: 'Pickup', value: offers.whenText(terms, now) }, ...(waiting ? [{ label: 'Offer expires', value: `${words.nearDay(until, now)} · ${words.hour(until)}` }] : [])],
    outdated: null, lead: null, line: at ? `Pickup ${offers.dayIn(at[0], now)} ${words.fromTo(at[0], at[1])}.` : null,
    money: view.you_get_cents != null ? { rows: [{ label: 'Buyer offers', value: price }, { label: 'Pantopus fee', value: words.dollars(view.fee_cents) }, { label: 'You receive', value: words.dollars(view.you_get_cents), strong: true }], net_cents: view.you_get_cents } : null,
    why: null, payment: waiting || free ? null : { state: 'ready', confirmed: false, line: PAYMENT.none },
    note: waiting ? `Decide by ${words.near(until, now)}. ${free ? 'Your yes books the pickup.' : 'They have a day to pay, and that books the pickup.'} Your address opens to them only shortly before it.` : `They have until ${words.near(until, now)} to pay. Nobody else is let go before that.`,
    controls: [
      ...(waiting ? [{ kind: 'offer_accept', label: free ? 'Give it to them' : `Accept ${price} offer`, style: 'filled', enabled: view.can.approve, why: view.can.approve ? null : 'You already said yes to another one.', send: write('POST', `${base(row)}/${invite.id}/approve`, { terms_digest: view.terms_digest }) }] : []),
      ...(view.can.decline ? [{ kind: 'offer_decline', label: waiting ? 'Pass' : 'Withdraw acceptance', style: waiting ? 'plain' : 'destructive', enabled: true, why: null, send: write('POST', `${base(row)}/${invite.id}/decline`) }] : []),
    ],
    talk: null, propose: null, note_line: null,
  };
}
/** The one whose pickup is booked: now each knows the other's name. The rest of it is on the thing's own page. */
function bookedView(row, invite, dispatch, now) {
  const free = !isPaid(row.route_mode);
  const total = free ? 0 : Number(dispatch.price_cents) || 0;
  const window = dispatch.pickup?.window;
  const terms = { total_cents: total, item_cents: total, delivery_cents: 0, handoff: 'pickup', window: window?.start_at ? { start: window.start_at, end: window.end_at, zone: zoneOf(row) } : null, loading: null };
  const paid = (dispatch.payments || []).find((one) => one.role === 'price');
  const at = offers.localWindow(terms);
  return {
    card: cards.ofThing(asItem(row), { cents: total, handoff: 'pickup', from: at?.[0], to: at?.[1], now }), id: invite.id, audience: 'private', status: goodsViews.CLOSED.includes(row.status) ? 'completed' : 'accepted', badge: badges.forPrivate('taken', { owner: true, status: row.status, free }), accepted_by: YES_BY, buyer: null, who_line: dispatch.other_party?.name || 'Someone with a verified home', message: null, counter_cents: null, accepted_until: null, held_line: null, updated_at: dispatch.updated_at,
    title: offers.sellerTitle(terms, now), total_cents: total, terms, facts_version: null, terms_key: null, rows: [{ label: 'Payment total', value: free ? 'Free' : words.dollars(total), strong: true }, { label: 'Pickup', value: offers.whenText(terms, now) }],
    outdated: null, lead: null, line: `${dispatch.status_text}${/[.!?]$/.test(dispatch.status_text) ? '' : '.'}`, money: null, why: null, payment: free ? null : { state: paid?.state || 'none', confirmed: ['authorized', 'captured'].includes(paid?.state), line: PAYMENT[paid?.state] || PAYMENT.none },
    note: null, controls: [], talk: null, propose: null, note_line: null,
  };
}

/** The offers of one private thing as the ranking of a seller's strategy reads them, and in words. */
async function offersOf(user, row, at) {
  const now = words.at(at, zoneOf(row));
  const [dispatch, invites] = await Promise.all([goodsViews.ownerView(row, { withNote: false }), store.invitesOf([row.id])]);
  const taken = row.accepted_fulfiller_id && invites.find((invite) => invite.status === 'accepted');
  if (taken) return { dispatch, now, list: [{ invite: taken, view: bookedView(row, taken, dispatch, now) }] };
  const asked = invites.filter((invite) => dispatch.offers.some((one) => one.id === invite.id));
  // Someone blocked since isn't there any more, as Dispatch would refuse the yes.
  const blocked = await people.blockedAmong(user.id, asked.map((invite) => invite.candidate_id));
  const list = dispatch.offers.map((view) => ({ view, invite: asked.find((invite) => invite.id === view.id) })).filter(({ invite }) => invite && !blocked.has(people.key(invite.candidate_id)))
    .map(({ view, invite }) => ({ invite, view: offerView(row, invite, view, now) }));
  // Most money first, then who came first. One they said yes to already stands above.
  return { dispatch, now, list: list.sort((a, b) => Number(b.view.status === 'accepted') - Number(a.view.status === 'accepted') || (b.view.money?.net_cents ?? b.view.total_cents) - (a.view.money?.net_cents ?? a.view.total_cents) || Date.parse(a.invite.sent_at) - Date.parse(b.invite.sent_at)) };
}

// With offers beside it, how many there are is said once.
const UP = 'Up. Pantopus tells you when someone wants it.';
/** `list`: what is shown of its offers. One that isn't there for this reader isn't counted in words either. */
const statusLine = (row, list, text) => (!WAITING.includes(row.status) || row.scope_packet.deal ? text : list.some((one) => one.view.status === 'pending') ? 'Only people it fits can see it.' : UP);
/** The offers in the order of this owner's instruction, while it runs, and why it would take one. */
async function inOrder(user, row, list, now) {
  // While one was said yes to no other can be accepted, so none is recommended.
  const promised = list.some((one) => one.view.status !== 'pending');
  const deal = await require('../board').dealForPrivate(user, row.id);
  return { deal: deal && { id: deal.id, state: deal.state, revision: deal.revision }, ...require('./goal').ranked(row, list, deal?.state === 'on' && !promised ? deal.terms : null, now) };
}
const countLine = (count) => (count ? `${words.numberWord(count)} ${words.plural(count, 'offer')}` : null);

/** GET /api/listings/private/:id/inbox, for its owner: the fields of a listing's inbox (07-items-contract.md, section 8). */
async function page(user, dispatchId, at = new Date()) {
  const row = await own(user, dispatchId);
  const { dispatch, list: all, now } = await offersOf(user, row, at);
  const { list, deal, recommendation, no_pick: noPick } = await inOrder(user, row, all, now);
  const waiting = list.filter((one) => one.view.status === 'pending').length;
  return {
    as_of: at.toISOString(), ref: ref(row.id), audience: 'private', audience_line: LABEL.private, listing_id: null, title: dispatch.scope.item_specs.title, status: row.status, status_line: statusLine(row, list, dispatch.status_text), count_line: countLine(waiting),
    asking_line: priceLine(Number(row.scope_packet.terms?.ask_cents), !isPaid(row.route_mode)), offers: list.map((one) => one.view), talks: [], recommendation, no_pick: noPick, deal, evidence: null, link: link(row.id),
    empty: list.length ? null : WAITING.includes(row.status) ? { title: 'No offers yet', line: 'You’ll get a notification when someone it fits makes one.' } : { title: dispatch.status_text, line: 'Nothing waits for you here.' },
  };
}
async function own(user, dispatchId) {
  const row = await goodsItems.own(dispatchId, user.id).catch((err) => { if (err.code === 'NOT_FOUND') return null; throw err; });
  if (!row || !MODES.includes(row.route_mode)) throw new DealError(404, 'ITEM_NOT_FOUND', 'This isn’t here any more.');
  return row;
}

// ─── Everything they sell ──────────────────────────────────────────────────

async function ownListings(userId) {
  const { data, error } = await supabaseAdmin.from('Listing').select('*').eq('user_id', userId).in('status', ['active', 'pending_pickup']).eq('is_wanted', false).order('created_at', { ascending: false }).limit(LISTINGS);
  if (error) throw new Error(`Own listings read failed: ${error.message}`);
  const ids = (data || []).map((listing) => listing.id);
  const { data: open, error: unread } = ids.length ? await supabaseAdmin.from('ListingOffer').select('listing_id, status, expires_at').in('listing_id', ids).in('status', offers.OPEN.concat('accepted')).limit(1000) : { data: [] };
  if (unread) throw new Error(`Offers read failed: ${unread.message}`);
  const asked = new Set((open || []).filter((offer) => offer.status === 'accepted' || Date.parse(offer.expires_at) > Date.now()).map((offer) => offer.listing_id));
  return { listings: data || [], asked };
}

/** A public offer's buttons with where each answer goes, so that one screen can hold both kinds. */
const withSend = (listing) => (offer) => ({ ...offer, audience: 'public', who_line: offer.buyer?.displayName || null, controls: offer.controls.map((one) => ({ ...one, send: write('POST', `/api/listings/${listing.id}/offers/${offer.id}/${{ offer_accept: 'accept', offer_decline: 'decline' }[one.kind]}`) })) });

function entry({ about, audience, title, photo, asking, line, list, deal = null, recommendation = null, no_pick: noPick = null, to, inboxPath, at, came }) {
  const waiting = list.filter((offer) => offer.status === 'pending');
  const promised = list.some((offer) => offer.status === 'accepted');
  // Of the thing as a whole: the one that waits for an answer, else the one that was promised. Nothing yet has none.
  const said = (waiting.find((offer) => offer.badge) || list.find((offer) => offer.status === 'accepted'))?.badge || null;
  return {
    badge: said,
    ref: about, audience, audience_line: LABEL[audience], title, photo: photo || null, asking_line: asking, status_line: line, state: waiting.length ? 'offers' : promised ? 'promised' : 'open', count: waiting.length, count_line: countLine(waiting.length),
    offers: list, recommendation, no_pick: noPick, deal, link: to, inbox: inboxPath, sort: { first: waiting.length ? 0 : promised ? 1 : 2, until: Math.min(Infinity, ...waiting.map((offer) => offer.until)), came: Date.parse(came || at) },
  };
}

async function publicEntry(user, listing, asked, at) {
  const more = { about: { type: 'listing', id: listing.id }, audience: 'public', title: listing.title, photo: result.picturesIn(listing)[0]?.url, asking: priceLine(Math.round(Number(listing.price || 0) * 100), offers.isFree(listing)), to: `pantopus://listings/${listing.id}/offers`, inboxPath: `/api/listings/${listing.id}/inbox`, at, came: listing.created_at };
  if (!asked) return entry({ ...more, line: 'Listed', list: [] });
  // A listing's own inbox, whole: its order and its reasons are the seller's instruction for it.
  const [deal, on] = await Promise.all([require('../board').dealFor(user, listing.id), talks.talkOn(user)]);
  const page_ = await inbox.page(listing, { deal, on, at, prices: false });
  const list = page_.offers.map(withSend(listing)).map((offer) => ({ ...offer, until: Date.parse(offer.expires_at || '') || Infinity }));
  return entry({ ...more, line: listing.status === 'pending_pickup' ? list.find((offer) => offer.status === 'accepted')?.payment?.line || 'On hold for an accepted offer' : 'Listed', list, deal: page_.deal, recommendation: page_.recommendation, no_pick: page_.no_pick });
}
/** Whether anything about it is waiting or promised, so that it is worth reading whole. */
const isBusy = (row) => row.status !== 'routing' || Boolean(row.scope_packet.deal);
/** One that is only up: nothing of it is read again. */
const quietEntry = (row, files, at) => {
  const { title, photo_file_ids: photos = [] } = row.scope_packet.item_specs;
  return entry({ about: ref(row.id), audience: 'private', title, photo: files.get(people.key(photos[0]))?.url, asking: priceLine(Number(row.scope_packet.terms?.ask_cents), !isPaid(row.route_mode)), line: UP, list: [], to: link(row.id), inboxPath: `/api/listings/private/${row.id}/inbox`, at, came: row.created_at });
};
async function privateEntry(user, row, at) {
  const { dispatch, list: all, now } = await offersOf(user, row, at);
  const { list, deal, recommendation, no_pick: noPick } = await inOrder(user, row, all, now);
  return entry({
    about: ref(row.id), audience: 'private', title: dispatch.scope.item_specs.title, photo: dispatch.scope.item_specs.photos?.[0]?.url, asking: priceLine(Number(row.scope_packet.terms?.ask_cents), !isPaid(row.route_mode)), line: statusLine(row, list, dispatch.status_text),
    list: list.map(({ invite, view }) => ({ ...view, until: Date.parse(invite.expires_at || '') || Infinity })), to: link(row.id), inboxPath: `/api/listings/private/${row.id}/inbox`, at, came: row.created_at, deal, recommendation, no_pick: noPick,
  });
}

/** `fn` for each, a few at a time, in the list's order. */
async function inTurns(list, fn) {
  const out = [];
  for (let i = 0; i < list.length; i += AT_ONCE) out.push(...await Promise.all(list.slice(i, i + AT_ONCE).map(fn)));
  return out;
}

/** GET /api/listings/selling: everything this person sells or gives away, what waits for an answer first. */
async function selling(user, at = new Date()) {
  const [{ listings, asked }, { rows }] = await Promise.all([ownListings(user.id), goodsItems.listMine({ user, status: 'active', limit: 50 })]);
  const privates = rows.filter((row) => MODES.includes(row.route_mode));
  // Only what has offers is read whole, the first ones; the rest says that it is listed.
  const whole = new Set(listings.filter((listing) => asked.has(listing.id)).slice(0, OPENED).map((listing) => listing.id));
  const quiet = privates.filter((row) => !isBusy(row));
  const files = await goodsViews.filesFor(quiet.map((row) => row.scope_packet.item_specs.photo_file_ids?.[0]));
  const items = [...await inTurns(listings, (listing) => publicEntry(user, listing, whole.has(listing.id), at)), ...await inTurns(privates.filter(isBusy), (row) => privateEntry(user, row, at)), ...quiet.map((row) => quietEntry(row, files, at))]
    .sort((a, b) => a.sort.first - b.sort.first || a.sort.until - b.sort.until || b.sort.came - a.sort.came);
  const waiting = items.filter((one) => one.count);
  const count = waiting.reduce((sum, one) => sum + one.count, 0);
  return {
    as_of: at.toISOString(), count, count_line: count ? `${countLine(count)}${waiting.length > 1 ? ` on ${words.numberWord(waiting.length).toLowerCase()} things` : ''}` : null,
    items: items.map(({ sort: _sort, offers: list, ...one }) => ({ ...one, offers: list.map(({ until, ...offer }) => ({ ...offer, expires_at: Number.isFinite(until) ? new Date(until).toISOString() : null })) })),
    empty: items.length ? null : { title: 'Nothing for sale yet', line: 'What you sell shows up here, with every offer in one place.' },
  };
}

module.exports = { MODES, WAITING, PROMISED, page, own, offersOf, selling, zoneOf, LABEL };
