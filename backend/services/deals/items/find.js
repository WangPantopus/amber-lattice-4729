'use strict';

/**
 * The items that fit a buyer's goal (docs/product/deal-agent/07-items-contract.md, section 7): what they must have, from confirmed facts alone; how and
 * by when they need it; and the whole price with delivery. What isn't confirmed is asked about, never assumed. Nothing is ever widened: an
 * item over the limit, too late or pickup only stays outside, and is only named to explain the one that fits.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const { typedWords, holdsWord } = require('../../../utils/typedWords');
const { applyMuteAndBlockFilters } = require('../../marketplace/marketplaceService');
const { kindMeant } = require('../../../config/itemFacts');
const words = require('../words');
const places = require('../places');
const facts = require('./facts');
const handoff = require('./handoff');
const offers = require('./offers');
const evidence = require('./evidence');
const cards = require('../card');
const questions = require('./questions');
const result = require('./result');
const badges = require('../badge');
// Lazily: what is private is Dispatch's, and only read where its switch is on.
const privately = () => require('./private/find');

// What changes hands for good. A rental, a sublet and an offer to work are listings too, and none of them is a desk.
const KEEPS = ['sell_item', 'free_item', 'vehicle_sale', 'flash_sale'];
const SHOWN = 20;
const READ = 1000;
const FIELDS = 'id, user_id, title, description, price, is_free, is_wanted, category, condition, status, listing_type, latitude, longitude, location_name, location_address, location_precision, reveal_policy, visibility_scope, radius_miles, expires_at, created_at, sold_at, item_facts, handoff, facts_version, facts_changed';
const OPEN = ['pending', 'countered', 'accepted'];

/** Whether an item is the thing they look for, before anything about its price: the kind, or their words. */
function isIt(listing, terms) {
  const kind = facts.kindOf(listing) || kindMeant(listing.title, listing.category);
  if (terms.kind && kind !== terms.kind) return false;
  if (terms.kind) return true;
  if (terms.category && listing.category !== terms.category) return false;
  return !unsaidWords(listing, terms).length;
}
/**
 * What they typed that the listing doesn't say. Once it is clear what kind of thing they look for this only puts one before another and is said beside it:
 * a "height-adjustable desk" is a standing desk, and whether it is electric is on the list of what they need.
 */
function unsaidWords(listing, terms) {
  const kind = facts.kindOf(listing) || kindMeant(listing.title, listing.category);
  const texts = [listing.title, listing.description, facts.KINDS[kind]?.label];
  return typedWords(terms.query).filter((word) => !holdsWord(texts, word));
}

async function nearby(userId, home, terms, now) {
  let query = evidence.within(supabaseAdmin.from('Listing').select(FIELDS).eq('status', 'active').eq('is_wanted', false).or(`listing_type.is.null,listing_type.in.(${KEEPS.join()})`).neq('user_id', userId).gt('expires_at', new Date(now).toISOString()), evidence.boxAround(home, terms.radius_miles));
  if (terms.category) query = query.eq('category', terms.category);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(READ);
  if (error) throw new Error(`Nearby items read failed: ${error.message}`);
  // As browse shows them to this person: no blocks, mutes or hidden items, and only as far as each seller lets it be seen.
  const seen = await applyMuteAndBlockFilters((data || []).filter((listing) => isIt(listing, terms)), userId);
  return seen.map((listing) => ({ listing, miles: handoff.milesTo(listing, home) }))
    .filter(({ listing, miles }) => miles != null && miles <= terms.radius_miles && (listing.visibility_scope !== 'radius' || miles <= Number(listing.radius_miles)));
}

/** Whether a goal would tell its owner of this new item. What it wouldn't tell is left to the alert it came from (marketplace/savedSearchService.js). */
async function wouldTell(row, listing, now = Date.now()) {
  const terms = row.config;
  const home = await places.homeOf(row.user_id);
  if (!home || !KEEPS.includes(listing.listing_type || 'sell_item') || !isIt(listing, terms)) return false;
  const miles = handoff.milesTo(listing, home);
  if (miles == null || miles > terms.radius_miles || (terms.category && listing.category !== terms.category)) return false;
  // Shown only so far: the goal wouldn't see it either.
  if (listing.visibility_scope === 'radius' && miles > Number(listing.radius_miles)) return false;
  return judge({ listing, miles }, home, terms, new Map(), now).fit === 'yes';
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
    else why = said?.pickup ? 'late' : said ? 'delivery_only' : 'hours';
  }
  if (terms.handoff !== 'pickup' && said?.delivery) {
    const [slot] = handoff.slots(said.delivery, handoff.zoneOf(listing), { now, by });
    if (!handoff.reaches(listing, home)) why = 'far';
    else if (!slot) why = 'late';
    else out.push({ way: 'delivery', price: said.delivery.price_cents, slot });
  } else if (terms.handoff === 'delivery') why = said ? 'pickup_only' : 'hours';
  return { ways: out, why };
}

/** The way they prefer first, or no difference. Only ever asked between two that are otherwise equal (services/deals/learn). */
const preferred = (prefer) => (a, b) => (prefer ? Number(b.way === prefer) - Number(a.way === prefer) : 0);

/**
 * "Worth to you": what a delivered one, or one they can have today, counts as less in their own order of what fits. In cents, on every item; only a list
 * that is made for its owner is put in order by it (`weigh`).
 */
const isToday = (slot, zone, now) => Boolean(slot) && words.at(slot.start, zone).hasSame(words.at(now, zone), 'day');
const worthOf = ({ way, today }, terms) => ((way === 'delivery' && terms.worth_delivery_cents) || 0) + ((today && terms.worth_today_cents) || 0);
const weighs = (terms) => Boolean(terms.worth_delivery_cents || terms.worth_today_cents);
// "Up to $15 more": at exactly that much more it still comes first.
const byWorth = (a, b) => (a.total - (a.worth || 0)) - (b.total - (b.worth || 0)) || (b.worth || 0) - (a.worth || 0);

/** What they must have against what is confirmed, one by one. `heard`: what the seller told only this person. */
const mustsOf = (listing, terms, heard) => terms.must.map((must) => {
  const stands = facts.meets(listing, must);
  const own = stands === 'unsaid' && heard?.get(must.key);
  return { must, answer: own?.state === 'answered' ? facts.meets({ item_facts: { kind: terms.kind, facts: { [must.key]: { value: own.value } } } }, must) : stands, own: Boolean(own?.state === 'answered'), asked: own?.state || null };
});
/** One item against the goal: { fit: 'yes' | 'ask' | 'no', why, … }. */
function judge({ listing, miles }, home, terms, heard, now, prefer = null, weigh = false) {
  const base = { listing, miles: places.wholeMiles(miles), unsaid: unsaidWords(listing, terms) };
  if (!facts.conditionReaches(listing, terms.condition)) return { ...base, fit: 'no', why: 'condition' };
  const said = mustsOf(listing, terms, heard);
  if (said.some((one) => one.answer === 'no')) return { ...base, fit: 'no', why: 'fact' };
  const { ways, why } = waysOf(listing, home, terms, now);
  const free = offers.isFree(listing);
  const price = free ? 0 : Math.round(Number(listing.price || 0) * 100);
  // Whichever way they asked for most: the soonest hour, or the lowest full price.
  const [byTotal, bySlot] = [(a, b) => a.total - b.total, (a, b) => (a.slot?.end || Infinity) - (b.slot?.end || Infinity)];
  const zone = handoff.zoneOf(listing);
  const all = ways.map((one) => ({ ...one, today: isToday(one.slot, zone, now) })).map((one) => ({ ...one, total: price + (free ? 0 : one.price), worth: worthOf(one, terms) }));
  // A way inside their total comes before one over it, however soon that is.
  const inside = terms.limit_cents ? all.filter((one) => one.total <= terms.limit_cents) : all;
  const byWay = preferred(prefer);
  const way = (inside.length ? inside : all).sort((a, b) => (terms.priority === 'soonest' ? bySlot(a, b) || byTotal(a, b) || byWay(a, b) : terms.priority === 'lowest_cost' ? byTotal(a, b) || bySlot(a, b) || byWay(a, b) : (weigh ? byWorth(a, b) : byTotal(a, b)) || byWay(a, b) || bySlot(a, b)))[0] || null;
  // Without a price there is no total to show.
  const full = { ...base, price, total: way && (price || free) ? way.total : null, way: way?.way || null, delivery: free ? 0 : way?.price || 0, slot: way?.slot || null, today: Boolean(way?.today), worth: way?.worth || 0, said };
  // The price alone is over their total: no hour the seller could still name changes that.
  if (!way && terms.limit_cents && price > terms.limit_cents) return { ...full, fit: 'no', why: 'limit' };
  if (!way) return { ...full, fit: why === 'hours' ? 'ask' : 'no', why };
  if (!free && !price) return { ...full, fit: 'ask', why: 'price' };
  const unsaid = said.filter((one) => one.answer === 'unsaid');
  const open = unsaid.map((one) => one.must.key);
  if (terms.limit_cents && way.total > terms.limit_cents) return { ...full, fit: 'no', why: 'limit', open };
  return open.length ? { ...full, fit: 'ask', why: 'facts', open, asked: unsaid.every((one) => one.asked), unsure: unsaid.length > 0 && unsaid.every((one) => one.asked === 'unsure') } : { ...full, fit: 'yes', why: null, open };
}

/**
 * Whether terms two people discuss are what this goal asks for: null, or what differs, as `waysOf` and `judge` say it. The seller's words in a discussion
 * aren't a match only because they were said there.
 */
function differs(listing, said, home, terms) {
  if (mustsOf(listing, terms, null).some((one) => one.answer === 'no')) return 'fact';
  if (terms.handoff !== 'either' && said.handoff !== terms.handoff) return said.handoff === 'pickup' ? 'pickup_only' : 'delivery_only';
  if (said.handoff === 'delivery' && !(home && handoff.reaches(listing, home))) return 'far';
  if (terms.by && !(said.window && Date.parse(said.window.end) <= Date.parse(terms.by))) return 'late';
  return terms.limit_cents && said.total_cents > terms.limit_cents ? 'limit' : null;
}

// Between two that are otherwise equal: the one that says more of what they typed, then the older one.
const cameFirst = (a, b) => (a.unsaid?.length || 0) - (b.unsaid?.length || 0) || Date.parse(a.listing.created_at) - Date.parse(b.listing.created_at) || (a.listing.id < b.listing.id ? -1 : 1);
const endOf = (item) => item.slot?.end ?? Infinity;
const byEnd = (a, b) => (endOf(a) === endOf(b) ? 0 : endOf(a) < endOf(b) ? -1 : 1);
const conditionRank = (item) => ['new', 'like_new', 'good', 'fair', 'for_parts'].indexOf(item.listing.condition || 'for_parts');
const ORDERS = {
  best_value: (a, b) => a.total - b.total || conditionRank(a) - conditionRank(b) || byEnd(a, b) || cameFirst(a, b),
  lowest_cost: (a, b) => a.total - b.total || byEnd(a, b) || cameFirst(a, b),
  soonest: (a, b) => byEnd(a, b) || a.total - b.total || cameFirst(a, b),
};
/** The same, with a preference where the priority they chose leaves a tie. `weigh`: "Best value" counts what a delivery or today is worth to them. */
function orderFor(priority, prefer, weigh = false) {
  if (weigh) { const [rest, byWay] = [ORDERS.best_value, preferred(prefer)]; return (a, b) => byWorth(a, b) || byWay(a, b) || rest(a, b); }
  const order = ORDERS[priority] || ORDERS.best_value;
  if (!prefer) return order;
  const byWay = preferred(prefer);
  return {
    lowest_cost: (a, b) => a.total - b.total || byEnd(a, b) || byWay(a, b) || order(a, b), soonest: (a, b) => byEnd(a, b) || a.total - b.total || byWay(a, b) || order(a, b),
  }[priority] || ((a, b) => a.total - b.total || byWay(a, b) || order(a, b));
}

/**
 * Everything about a goal now: { fits, ask, outside, mine, noHome }, best first. `mine`: this person's own open offers on such items.
 * Rules alone: the same items and the same goal always give the same answer. `plain`: without what they let Pantopus remember, for whoever writes
 * to a seller: a preference never shapes an offer, and nor does what something is worth to them, which `weighed` has for what only they read. `others`: for the people the owner lives with (../household.js), as if the owner had asked nobody and
 * offered nothing. All of it is public; what is private stands beside it in `private` (private/find.js), or null
 * without that switch. `strict`: a job stops when that can't be read; a page does without. `fresh`: for whoever sends offers or begins discussions for them. All that fit, not only the
 * twenty of a page, and without those that this person ever made an offer on or discussed: else twenty old ones would stand before a new one for good.
 */
async function matchesFor(row, { now = Date.now(), plain = false, strict = true, others = false, fresh = false } = {}) {
  const terms = row.config;
  const home = await places.homeOf(row.user_id);
  const beside = await privately().matchesFor(row, { now, home, mustsOf, strict, others }).catch((err) => {
    if (strict) throw err;
    logger.warn('deals.private_matches_unread', { ruleId: row.id, error: err.message });
    return { unread: true, fits: [], ask: [], outside: [], mine: [], line: 'Private matches couldn’t be checked right now.' };
  });
  if (!home) return { compared: [], fits: [], ask: [], outside: [], mine: [], noHome: true, home: null, private: beside };
  const near = await nearby(row.user_id, home, terms, now);
  const ids = near.map(({ listing }) => listing.id);
  const [heard, own] = await Promise.all([others ? new Map() : questions.mineFor(row.user_id, ids), offersOf(row, terms)]);
  const offered = fresh ? await hadBefore(row.user_id, ids) : new Set(others ? [] : own.map((offer) => offer.listing_id));
  const prefer = plain ? null : await require('../learn/use').tieOf(row, 'item_way');
  const all = near.filter(({ listing }) => !offered.has(listing.id));
  const judgeAll = (way, weigh) => all.map((one) => judge(one, home, terms, heard.get(one.listing.id), now, way, weigh));
  const weigh = !plain && weighs(terms);
  const judged = judgeAll(prefer, weigh);
  const inOrder = (way, by) => judgeAll(way, by).filter((item) => item.fit === 'yes').sort(orderFor(terms.priority, way, by));
  const of = (fit) => judged.filter((item) => item.fit === fit);
  const fits = of('yes').sort(orderFor(terms.priority, prefer, weigh));
  // The one that would have been first without their preference (decidedIn).
  const [first = null] = prefer ? inOrder(null, weigh) : [];
  // And without what something is worth to them (worthLine).
  const [cheapest = null] = weigh ? inOrder(prefer, false) : [];
  return { compared: all.map((one) => one.listing.id), first, weigh, cheapest, weighed: plain && !others && weighs(terms) ? inOrder(null, true) : null, fits: fresh ? fits : fits.slice(0, SHOWN), ask: of('ask').sort((a, b) => (a.total ?? Infinity) - (b.total ?? Infinity) || cameFirst(a, b)).slice(0, SHOWN), outside: of('no'), mine: own, home, tie: prefer, private: beside };
}
/** Whether this goal has what it looked for: an offer the seller said yes to, or one that is theirs already, public or private. */
const AGREED = ['accepted', 'completed'];
const agreedIn = (found, statuses = AGREED) => [...found.mine, ...(found.private?.mine || [])].some((offer) => statuses.includes(offer.status));
/** Public and private things in one list, by the goal's own order. Two that look alike stay two: nothing here compares them. */
/** Whether an offer of their own waits for an answer. */
const waitsIn = (found) => found.mine.some((offer) => ['pending', 'countered'].includes(offer.status)) || (found.private?.mine || []).some((offer) => offer.status === 'pending');
const together = (found, terms) => (found.private?.fits.length ? [...found.fits, ...found.private.fits].sort(orderFor(terms.priority, found.tie, found.weigh)) : found.fits);
/**
 * The way they prefer, where it made the difference in the list an app draws (`all`: with the private ones): the first one would have been another,
 * or come another way. Else null, and nothing is said of it.
 */
function decidedIn(found, terms, { all = false } = {}) {
  const [best] = all ? together(found, terms) : found.fits;
  if (!found.tie || !best) return null;
  const [without] = [found.first, ...(all ? found.private?.fits || [] : [])].filter(Boolean).sort(orderFor(terms.priority, null, found.weigh));
  return without.listing.id !== best.listing.id || without.way !== best.way ? found.tie : null;
}
const preferLine = (prefer) => (prefer ? `Another one costs the same. You prefer ${prefer}, so I put this one first.` : null);
/**
 * "$10 more, and it’s delivered. You said that’s worth $15.": why the first one costs more than another that fits, where what they said it is worth made the
 * difference (`all`: with the private ones). Else null.
 */
function worthLine(found, terms, { all = false } = {}) {
  const [best] = all ? together(found, terms) : found.fits;
  if (!found.weigh || !best?.worth) return null;
  const [without] = [found.cheapest, ...(all ? found.private?.fits || [] : [])].filter(Boolean).sort(orderFor(terms.priority, found.tie));
  if (without.listing.id === best.listing.id && without.way === best.way) return null;
  const brought = best.way === 'delivery';
  const [delivery, today] = [brought && without.way !== 'delivery' && terms.worth_delivery_cents, best.today && !without.today && terms.worth_today_cents];
  if (!delivery && !today) return null;
  const more = best.total - without.total;
  return `${more ? `${words.dollars(more)} more` : 'The same price'}, and ${brought ? `it’s delivered${today ? ' today' : ''}` : 'you can pick it up today'}. You said ${delivery && today ? `delivery is worth ${words.dollars(delivery)} and today ${words.dollars(today)}` : `that’s worth ${words.dollars(delivery || today)}`}.`;
}
/** Which of these this person ever made an offer on, however it ended, or discussed with its seller: that is between the two of them. */
async function hadBefore(userId, listingIds) {
  const had = new Set();
  // A hundred at a time: all of them in one address would be too long for it.
  for (let i = 0; i < listingIds.length; i += 100) {
    const some = listingIds.slice(i, i + 100);
    const [offers, threads] = await Promise.all([
      supabaseAdmin.from('ListingOffer').select('listing_id').eq('buyer_id', userId).in('listing_id', some),
      supabaseAdmin.from('DealThread').select('subject_id').eq('subject_kind', 'listing').in('subject_id', some).or(`opener_id.eq.${userId},responder_id.eq.${userId}`),
    ]);
    if (offers.error || threads.error) throw new Error(`Earlier offers read failed: ${(offers.error || threads.error).message}`);
    for (const one of offers.data) had.add(one.listing_id);
    for (const one of threads.data) had.add(one.subject_id);
  }
  return had;
}
/** What this person did by themself about such an item since the goal began: open offers, a yes, a purchase. */
async function offersOf(row, terms) {
  const { data, error } = await supabaseAdmin.from('ListingOffer').select(`id, listing_id, buyer_id, seller_id, status, amount, terms, facts_version, expires_at, responded_at, created_at, updated_at, ending, ending_at, ending_note, handover, reversal, sent_by_rule, sent_by_revision, rule_told, listing:listing_id!inner(${FIELDS})`).eq('buyer_id', row.user_id).in('status', [...OPEN, 'completed']).gte('updated_at', row.created_at).order('updated_at', { ascending: false }).limit(100);
  if (error) throw new Error(`Own offers read failed: ${error.message}`);
  // One of several that repeat: what was agreed before its period belongs to the one before, also when it is collected now.
  const from = row.config?.period ? Date.parse(row.config.period.from) : 0;
  // One whose seller sold it another way still reads "accepted", and is nobody's agreement any more. From the handover on they may have sold it to this very person, for
  // cash (item_sold_at_the_door in the database).
  const early = (at, offer) => Date.parse(at) < Date.parse(offer.terms?.window?.start) - 30 * 60 * 1000;
  const elsewhere = (offer) => offer.status === 'accepted' && (offer.ending ? !['charging', 'charged'].includes(offer.ending) && early(offer.ending_at, offer)
    // Never held on a card, and marked sold by its seller: nothing ended the offer then (item_sold_to_another).
    : ['sold', 'traded'].includes(offer.listing.status) && early(offer.listing.sold_at, offer));
  return (data || []).filter((offer) => !elsewhere(offer) && !(offer.responded_at && ['accepted', 'completed'].includes(offer.status) && Date.parse(offer.responded_at) < from) && isIt(offer.listing, terms) && !(offer.status === 'pending' && Date.parse(offer.expires_at) <= Date.now()));
}

// ─── In words ──────────────────────────────────────────────────────────────

const OUTSIDE = { pickup_only: 'is pickup only', delivery_only: 'is delivery only', far: 'isn’t delivered as far as you', late: 'can’t be there in time', limit: 'is over your limit' };
const DIFFERS = { fact: 'Something you must have isn’t so.', pickup_only: 'It has to be picked up.', delivery_only: 'It’s delivered, not picked up.', far: 'The seller doesn’t deliver as far as you.', late: 'It’s later than you need it.', limit: 'It’s over your total.' };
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

/**
 * A match as the page shows it. `terms` start the offer: the seller's own price and hours, to review and send by hand. `photos`: only where they were read.
 * It is at the seller's own price, so nothing here is below it.
 */
function matchView(item, terms, now, { photos = null } = {}) {
  const { listing } = item;
  const zone = handoff.zoneOf(listing);
  const at = item.slot && [words.at(item.slot.start, zone), words.at(item.slot.end, zone)];
  const packet = item.way && item.total != null && { total_cents: item.total, item_cents: item.price, delivery_cents: item.delivery, handoff: item.way, window: item.slot && { start: new Date(item.slot.start).toISOString(), end: new Date(item.slot.end).toISOString(), zone }, loading: null };
  const has = (item.said || []).filter((one) => one.answer === 'yes').map(({ must, own }) => ({ key: must.key, text: facts.mustText(terms.kind, must), line: `${facts.mustText(terms.kind, must)}, ${own ? 'the seller told you' : 'confirmed by the seller'}` }));
  const open = (item.open || []).map((key) => facts.factOf(terms.kind, key)).filter(Boolean);
  // Only a listing whose seller chose a kind has a list to ask from.
  const listed = facts.kindOf(listing) === terms.kind;
  return {
    // What it shows first (../card.js). Its reason, if it is the one, stands on the proposal.
    card: cards.ofThing(listing, { cents: packet ? item.total : offers.isFree(listing) ? 0 : item.price || null, handoff: packet ? item.way : null, from: at?.[0], to: at?.[1], now, photo: photos?.[0]?.url, complete: item.fit === 'yes' ? cards.completeOf(item.said, terms.kind) : null }),
    listing_id: listing.id, title: listing.title, ...(photos ? { photos } : {}), asking: result.askingOf(listing), below_asking: null, fit: item.fit, headline: packet && item.fit !== 'ask' ? offers.buyerTitle(packet, now) : item.price ? words.dollars(item.price) : null, total_cents: item.total,
    rows: packet ? offers.rowsOf(listing, packet, { reader: 'buyer', now }).filter((row) => row.label !== 'Loading') : [], condition: facts.conditionText(listing),
    when_line: at ? `${item.way === 'delivery' ? 'Delivery' : 'Pickup'} ${offers.dayIn(at[0], now.setZone(zone))} ${words.fromTo(at[0], at[1])}` : null, place_line: `${item.miles} mi`,
    has: has.map(({ key, line }) => ({ key, line })), missing: listed ? open.map((fact) => ({ key: fact.key, question: fact.question })) : [], asked: Boolean(item.asked), words_missing: item.unsaid || [],
    why: item.fit !== 'ask' ? null : ASK_WHY[item.why] || (item.unsure ? 'The seller isn’t sure.' : item.asked ? 'Waiting for the seller to answer.' : `The listing doesn’t say: ${open.map((fact) => words.lower(fact.type === 'yes_no' ? fact.want.label : fact.label)).join(', ')}.${listed ? '' : ' Send them a message to ask.'}`),
    terms: item.fit === 'yes' ? termsFor(item) : null, link: `pantopus://listings/${listing.id}`,
  };
}

/** The one Pantopus would look at first, as a proposal to review (03B): the seller's price, or terms they suggested. `prefer`: from decidedIn. */
function proposalView(best, found, terms, now, { evidenceLine, prefer = null, worth = null, photos = [] }) {
  const view = matchView(best, terms, now, { photos });
  const met = (best.said || []).filter((one) => one.answer === 'yes').map(({ must }) => words.lower(facts.mustText(terms.kind, must)));
  const needs = [met.length ? `${words.capital(words.listed(met))}, confirmed by the seller.` : null, view.when_line ? `${view.when_line}.` : null].filter(Boolean);
  const why = [worth, cheaperLine(best, found.outside, terms), preferLine(prefer), evidenceLine].filter(Boolean).join(' ');
  return {
    card: { ...view.card, why: [needs.join(' '), why].filter(Boolean).join(' ') || null },
    // Theirs to send: nobody spoke about it yet, and their decision is what is missing.
    kind: 'match', badge: badges.badge('approval'), photos, asking: view.asking, below_asking: null, listing_id: best.listing.id, title: view.headline, name: best.listing.title, needs_title: 'Matches your requirements', needs_line: needs.join(' '), rows: view.rows.filter((row) => !['Pickup', 'Delivered'].includes(row.label)),
    why_title: 'Why this one', why, note: 'This is the seller’s own price. Nothing is sent until you send it.', button: best.total > 0 ? `Review ${words.dollars(best.total)} offer` : 'Review offer', terms: view.terms, talk: null, link: view.link,
  };
}
/**
 * Terms from a discussion as that proposal: what was settled, or what the seller suggested last and waits for this person (03B, "Seller proposed
 * these terms"). It goes to the discussion, where the whole of it is read and sent. `step`: whose offer it is, `until`: how long it stands.
 */
function talkProposal(listing, thread, step, terms, now, { settled, until, link, evidenceLine, other = null, photos = [] }) {
  const packet = step.terms;
  const rows = offers.rowsOf(listing, { ...packet, delivery_cents: packet.delivery_cents }, { reader: 'buyer', now });
  const met = (terms.must || []).filter((must) => facts.meets(listing, must) === 'yes').map((must) => words.lower(facts.mustText(terms.kind, must)));
  const by = words.longWhen(words.at(until, terms.zone), now);
  const hours = packet.window && offers.localWindow(packet);
  const needs = [other ? DIFFERS[other] : null, met.length ? `${words.capital(words.listed(met))}, confirmed by the seller.` : null, hours ? `${packet.handoff === 'delivery' ? 'Delivery' : 'Pickup'} ${offers.dayIn(hours[0], now.setZone(packet.window.zone))} ${words.fromTo(hours[0], hours[1])}.` : null].filter(Boolean).join(' ');
  const why = [listing.price && packet.item_cents < Math.round(Number(listing.price) * 100) ? `They ask ${words.dollars(Number(listing.price) * 100)} on the listing.` : null, evidenceLine].filter(Boolean).join(' ');
  return {
    // Only what differs is said of one that isn't all they asked for: over the total is over the total, whatever else fits.
    card: cards.ofThing(listing, {
      cents: packet.total_cents, handoff: packet.handoff, from: hours?.[0], to: hours?.[1], now, photo: photos[0]?.url, difference: result.belowAsking(listing, packet)?.line, why: [needs, why].filter(Boolean).join(' ') || null,
      complete: other ? DIFFERS[other].replace(/\.$/, '') : cards.completeOf(mustsOf(listing, terms, null), terms.kind),
    }),
    // Either way it is theirs to send or to answer.
    kind: settled ? 'settled' : 'suggested', badge: badges.badge('approval'), photos, asking: result.askingOf(listing), below_asking: result.belowAsking(listing, packet), listing_id: listing.id, title: offers.buyerTitle(packet, now), name: listing.title, needs_title: other ? 'Not all you asked for' : 'Matches your requirements',
    needs_line: needs, rows, why_title: 'Why this one', why,
    note: `${step.side === 'seller' ? 'Seller proposed these terms.' : 'You both like these terms.'} Review by ${by}.`, button: 'Review agreement', terms: null, talk: { id: thread.id, revision: step.revision }, link,
  };
}

module.exports = { AGREED, differs, wouldTell, matchesFor, agreedIn, waitsIn, together, decidedIn, preferLine, worthLine, worthOf, isToday, orderFor, mustsOf, cheaperLine, matchView, proposalView, talkProposal, judge, isIt, waysOf, offersOf, termsFor, FIELDS, ORDERS };
