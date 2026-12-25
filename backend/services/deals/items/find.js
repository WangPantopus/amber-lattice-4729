'use strict';

/**
 * The items that fit a buyer's goal (docs/product/deal-agent/07-items-contract.md, section 7): what they must have, from confirmed facts alone; how and
 * by when they need it; and the whole price with delivery. What isn't confirmed is asked about, never assumed. Nothing is ever widened: an
 * item over the limit, too late or pickup only stays outside, and is only named to explain the one that fits.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const { typedWords, holdsWord } = require('../../../utils/typedWords');
const { applyMuteAndBlockFilters } = require('../../marketplace/marketplaceService');
const { kindFrom } = require('../../../config/itemFacts');
const words = require('../words');
const places = require('../places');
const facts = require('./facts');
const handoff = require('./handoff');
const offers = require('./offers');
const evidence = require('./evidence');
const questions = require('./questions');

const SHOWN = 20;
const READ = 1000;
const FIELDS = 'id, user_id, title, description, price, is_free, is_wanted, category, condition, status, listing_type, latitude, longitude, location_name, location_address, location_precision, reveal_policy, visibility_scope, radius_miles, expires_at, created_at, item_facts, handoff, facts_version, facts_changed';
const OPEN = ['pending', 'countered', 'accepted'];

/** Whether an item is the thing they look for, before anything about its price: the kind, or their words. */
function isIt(listing, terms) {
  const kind = facts.kindOf(listing) || kindFrom(listing.title, listing.category);
  if (terms.kind && kind !== terms.kind) return false;
  if (!terms.kind && terms.category && listing.category !== terms.category) return false;
  const texts = [listing.title, listing.description, facts.KINDS[kind]?.label];
  return typedWords(terms.query).every((word) => holdsWord(texts, word));
}

async function nearby(userId, home, terms, now) {
  let query = evidence.within(supabaseAdmin.from('Listing').select(FIELDS).eq('status', 'active').eq('is_wanted', false).neq('user_id', userId).gt('expires_at', new Date(now).toISOString()), evidence.boxAround(home, terms.radius_miles));
  if (terms.category) query = query.eq('category', terms.category);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(READ);
  if (error) throw new Error(`Nearby items read failed: ${error.message}`);
  // As browse shows them to this person: no blocks, mutes or hidden items, and only as far as each seller lets it be seen.
  const seen = await applyMuteAndBlockFilters((data || []).filter((listing) => isIt(listing, terms)), userId);
  return seen.map((listing) => ({ listing, miles: handoff.milesTo(listing, home) }))
    .filter(({ listing, miles }) => miles != null && miles <= terms.radius_miles && (listing.visibility_scope !== 'radius' || miles <= Number(listing.radius_miles)));
}

/** The ways an item can come to this person in time: [{ way, price, slot }], or why none does. */
function waysOf(listing, home, terms, now) {
  const said = listing.handoff;
  const by = terms.by ? Date.parse(terms.by) : Infinity;
  const out = [];
  let why = null;
  if (terms.handoff !== 'delivery') {
    // A seller who hasn't said when is asked by an offer: it fits only somebody without a day.
    const [slot] = said?.pickup ? handoff.slots(said.pickup, handoff.zoneOf(listing), { now, by }) : [null];
    if (said?.pickup ? slot : !said && !terms.by) out.push({ way: 'pickup', price: 0, slot: slot || null });
    else why = said?.pickup ? 'late' : 'hours';
  }
  if (terms.handoff !== 'pickup' && said?.delivery) {
    const [slot] = handoff.slots(said.delivery, handoff.zoneOf(listing), { now, by });
    if (!handoff.reaches(listing, home)) why = 'far';
    else if (!slot) why = 'late';
    else out.push({ way: 'delivery', price: said.delivery.price_cents, slot });
  } else if (terms.handoff === 'delivery') why = said ? 'pickup_only' : 'hours';
  return { ways: out, why };
}

/** One item against the goal: { fit: 'yes' | 'ask' | 'no', why, … }. `heard`: what its seller told only this person. */
function judge({ listing, miles }, home, terms, heard, now) {
  const base = { listing, miles: places.wholeMiles(miles) };
  if (!facts.conditionReaches(listing, terms.condition)) return { ...base, fit: 'no', why: 'condition' };
  const said = terms.must.map((must) => {
    const stands = facts.meets(listing, must);
    const own = stands === 'unsaid' && heard?.get(must.key);
    return { must, answer: own?.state === 'answered' ? facts.meets({ item_facts: { kind: terms.kind, facts: { [must.key]: { value: own.value } } } }, must) : stands, own: Boolean(own?.state === 'answered'), asked: own?.state || null };
  });
  if (said.some((one) => one.answer === 'no')) return { ...base, fit: 'no', why: 'fact' };
  const { ways, why } = waysOf(listing, home, terms, now);
  const free = offers.isFree(listing);
  const price = free ? 0 : Math.round(Number(listing.price || 0) * 100);
  const way = ways.map((one) => ({ ...one, total: price + one.price })).sort((a, b) => a.total - b.total || (a.slot?.end || Infinity) - (b.slot?.end || Infinity))[0] || null;
  const full = { ...base, price, total: way ? way.total : null, way: way?.way || null, delivery: way?.price || 0, slot: way?.slot || null, said };
  if (!way) return { ...full, fit: why === 'hours' ? 'ask' : 'no', why };
  if (!free && !price) return { ...full, fit: 'ask', why: 'price' };
  const unsaid = said.filter((one) => one.answer === 'unsaid');
  const open = unsaid.map((one) => one.must.key);
  if (terms.limit_cents && way.total > terms.limit_cents) return { ...full, fit: 'no', why: 'limit', open };
  return open.length ? { ...full, fit: 'ask', why: 'facts', open, asked: unsaid.every((one) => one.asked) } : { ...full, fit: 'yes', why: null, open };
}

const cameFirst = (a, b) => Date.parse(a.listing.created_at) - Date.parse(b.listing.created_at) || (a.listing.id < b.listing.id ? -1 : 1);
const endOf = (item) => item.slot?.end ?? Infinity;
const byEnd = (a, b) => (endOf(a) === endOf(b) ? 0 : endOf(a) < endOf(b) ? -1 : 1);
const conditionRank = (item) => ['new', 'like_new', 'good', 'fair', 'for_parts'].indexOf(item.listing.condition || 'for_parts');
const ORDERS = {
  best_value: (a, b) => a.total - b.total || conditionRank(a) - conditionRank(b) || byEnd(a, b) || cameFirst(a, b),
  lowest_cost: (a, b) => a.total - b.total || byEnd(a, b) || cameFirst(a, b),
  soonest: (a, b) => byEnd(a, b) || a.total - b.total || cameFirst(a, b),
};

/**
 * Everything about a goal now: { fits, ask, outside, mine, noHome }, best first. `mine`: this person's own open offers on such items.
 * Rules alone: the same items and the same goal always give the same answer.
 */
async function matchesFor(row, { now = Date.now() } = {}) {
  const terms = row.config;
  const home = await places.homeOf(row.user_id);
  if (!home) return { fits: [], ask: [], outside: [], mine: [], noHome: true, home: null };
  const near = await nearby(row.user_id, home, terms, now);
  const ids = near.map(({ listing }) => listing.id);
  const [heard, own] = await Promise.all([questions.mineFor(row.user_id, ids), offersOf(row, terms)]);
  const offered = new Set(own.map((offer) => offer.listing_id));
  const judged = near.filter(({ listing }) => !offered.has(listing.id)).map((one) => judge(one, home, terms, heard.get(one.listing.id), now));
  const order = ORDERS[terms.priority] || ORDERS.best_value;
  const of = (fit) => judged.filter((item) => item.fit === fit);
  return { fits: of('yes').sort(order).slice(0, SHOWN), ask: of('ask').sort((a, b) => (a.total ?? Infinity) - (b.total ?? Infinity) || cameFirst(a, b)).slice(0, SHOWN), outside: of('no'), mine: own, home };
}
/** What this person did by themself about such an item since the goal began: open offers, a yes, a purchase. */
async function offersOf(row, terms) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select(`id, listing_id, status, amount, terms, facts_version, expires_at, created_at, updated_at, listing:listing_id!inner(${FIELDS})`).eq('buyer_id', row.user_id).in('status', [...OPEN, 'completed']).gte('updated_at', row.created_at).order('updated_at', { ascending: false }).limit(100);
  if (error) throw new Error(`Own offers read failed: ${error.message}`);
  return (data || []).filter((offer) => isIt(offer.listing, terms) && !(offer.status === 'pending' && Date.parse(offer.expires_at) <= Date.now()));
}

// ─── In words ──────────────────────────────────────────────────────────────

const OUTSIDE = { pickup_only: 'is pickup only', far: 'isn’t delivered as far as you', late: 'can’t be there in time', limit: 'is over your limit' };
/** "The $200 desk is pickup only.": why a cheaper one isn't the one, or null. */
function cheaperLine(best, outside, terms) {
  const [first] = outside.filter((item) => OUTSIDE[item.why] && item.price > 0 && item.price < best.total).sort((a, b) => a.price - b.price);
  return first ? `The ${words.dollars(first.price)} ${facts.KINDS[terms.kind]?.noun || 'one'} ${OUTSIDE[first.why]}.` : null;
}
const termsFor = (item) => ({
  facts_version: item.listing.facts_version, item_cents: item.price, handoff: item.way, starts_at: item.slot ? new Date(item.slot.start).toISOString() : null, ends_at: item.slot ? new Date(item.slot.end).toISOString() : null,
  loading: item.way === 'pickup' ? item.listing.handoff?.loading || null : null, expires_at: null,
});
const ASK_WHY = { price: 'They haven’t named a price.', hours: 'They haven’t said when it can be picked up or delivered.' };

/** A match as the page shows it. `terms` start the offer: the seller's own price and hours, to review and send by hand. */
function matchView(item, terms, now) {
  const { listing } = item;
  const zone = handoff.zoneOf(listing);
  const at = item.slot && [words.at(item.slot.start, zone), words.at(item.slot.end, zone)];
  const packet = item.way && { total_cents: item.total, item_cents: item.price, delivery_cents: item.delivery, handoff: item.way, window: item.slot && { start: new Date(item.slot.start).toISOString(), end: new Date(item.slot.end).toISOString(), zone }, loading: null };
  const has = (item.said || []).filter((one) => one.answer === 'yes').map(({ must, own }) => ({ key: must.key, line: `${facts.mustText(terms.kind, must)}, ${own ? 'the seller told you' : 'confirmed by the seller'}` }));
  const open = (item.open || []).map((key) => facts.factOf(terms.kind, key)).filter(Boolean);
  return {
    listing_id: listing.id, title: listing.title, fit: item.fit, headline: packet && item.fit !== 'ask' ? offers.buyerTitle(packet, now) : item.price ? words.dollars(item.price) : null, total_cents: item.total,
    rows: packet ? offers.rowsOf(listing, packet, { reader: 'buyer', now }).filter((row) => row.label !== 'Loading') : [], condition: facts.conditionText(listing),
    when_line: at ? `${item.way === 'delivery' ? 'Delivery' : 'Pickup'} ${offers.dayIn(at[0], now.setZone(zone))} ${words.fromTo(at[0], at[1])}` : null, place_line: `${item.miles} mi`,
    has, missing: open.map((fact) => ({ key: fact.key, question: fact.question })), asked: Boolean(item.asked),
    why: item.fit !== 'ask' ? null : ASK_WHY[item.why] || (item.asked ? 'Waiting for the seller to answer.' : `The listing doesn’t say: ${open.map((fact) => words.lower(fact.want.label)).join(', ')}.`),
    terms: item.fit === 'yes' ? termsFor(item) : null, link: `pantopus://listings/${listing.id}`,
  };
}

/** The one Pantopus would look at first, as a proposal to review (03B): the seller's price, or terms they suggested. */
function proposalView(best, found, terms, now, { said, evidenceLine }) {
  const view = matchView(best, terms, now);
  const needs = [view.has.length ? `${words.capital(words.listed(view.has.map((one, i) => (i ? words.lower(one.line.split(',')[0]) : one.line.split(',')[0]))))} confirmed by the seller.` : null, view.when_line ? `${view.when_line}.` : null].filter(Boolean);
  return {
    listing_id: best.listing.id, title: view.headline, name: best.listing.title, needs_title: 'Matches your requirements', needs_line: needs.join(' '), rows: view.rows.filter((row) => !['Pickup', 'Delivered'].includes(row.label)),
    why_title: 'Why this one', why: [cheaperLine(best, found.outside, terms), said, evidenceLine].filter(Boolean).join(' '), note: 'This is the seller’s own price. Nothing is sent until you send it.', button: 'Review offer', terms: view.terms, link: view.link,
  };
}

module.exports = { matchesFor, matchView, proposalView, judge, isIt, waysOf, offersOf, termsFor, FIELDS, ORDERS };
