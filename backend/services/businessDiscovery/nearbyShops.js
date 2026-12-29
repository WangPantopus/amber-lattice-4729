'use strict';

/**
 * Where else to look when an item search finds little: a few real shops near the point, from the business map's own
 * catalog, that by their name or kind may carry the thing.
 *
 * A shop here is a lead and nothing more. Nobody has said what it has in stock, so an answer never carries an item, a
 * price, a rating or a way to order; only who it is, where, how far, whether it is open by its listed hours, and its own
 * website and phone number when the listing has them.
 *
 * Never listed: a place that serves an area from a home, a closed or hidden one, one somebody has claimed or that is on
 * Pantopus already (the item search has looked there, and one the person blocked stays out by this too), and a listing
 * nobody has renewed for years.
 */

const logger = require('../../utils/logger');
const { fold } = require('../businessCatalog/format');
const searchWords = require('../businessMap/searchWords');

/** An item search that finds fewer than this that can still be had offers shops as well. */
const FEW = 3;
const SHOWN = 5;
// The nearest so many are asked for, and so many of them read in full: some turn out closed, claimed or too old.
const READ = 25;
const LOOKED_AT = 10;
const WAIT_MS = 2500;
const STALE_YEARS = 3;
const LEAST_CONFIDENCE = 0.5;
const METERS_A_MILE = 1609.344;

/** The kinds of place that sell things. Words that name a kind of business themselves ("haircut", "tires") may be any. */
const SELLS_THINGS = ['shops', 'groceries', 'food_drink', 'coffee', 'pets', 'kids', 'health'];

// Of what is about health only these sell things; the map's words for a pharmacy also find a practice called "Apothecary".
const SELLS_HEALTH = /pharmac|drug|chemist|optic|eyewear|medical suppl|vitamin/i;

/** Things, and the kinds of shop that sell them, in the words the business map's search knows. */
const SOLD_AT = [
  [/\b(sourdough|loaf|loaves|baguettes?|bagels?|croissants?|muffins?|scones?|cinnamon rolls?|cakes?|pies?|bread)\b/, ['bakery', 'grocery']],
  [/\b(milk|eggs?|butter|cheese|flour|sugar|rice|fruit|apples?|bananas?|vegetables?|tomato(es)?|potato(es)?|honey|snacks?|soda)\b/, ['grocery']],
  [/\b(beef|pork|chicken|sausages?|bacon)\b/, ['butcher', 'grocery']],
  [/\b(diapers?|baby wipes|baby formula|bandages?|vitamins?|sunscreen|thermometers?|ibuprofen|cough syrup|toothpaste|shampoo)\b/, ['pharmacy', 'grocery']],
  [/\b(brake pads?|motor oil|wiper blades?|car batter(y|ies)|spark plugs?)\b/, ['auto parts']],
  [/\b(drills?|hammers?|screws?|screwdrivers?|wrench(es)?|ladders?|paint|plywood|light bulbs?|extension cords?|batter(y|ies)|saws?|hoses?)\b/, ['hardware']],
  [/\b(seeds?|mulch|potting soil|fertilizer|potted plants?|houseplants?|shrubs?|seedlings?)\b/, ['garden center', 'hardware']],
  [/\b((dog|cat|pet|puppy|kitten) (food|treats?|toys?|beds?)|cat litter|leash(es)?|aquariums?)\b/, ['pet store']],
  [/\b(roses?|bouquets?|tulips?|flowers?)\b/, ['florist']],
  [/\b(novels?|comics?|books?)\b/, ['bookstore']],
  [/\b(lego|puzzles?|board games?|dolls?|toys?)\b/, ['toys']],
  [/\b(bike (helmets?|tubes?|locks?|pumps?)|bicycles?|bikes?)\b/, ['bike']],
  [/\b(jeans|dress(es)?|jackets?|coats?|shirts?|sweaters?|socks?)\b/, ['clothing']],
  [/\b(boots?|sandals?|sneakers?|running shoes)\b/, ['shoes']],
  [/\b(sofas?|couch(es)?|mattress(es)?|desks?|bookshel(f|ves)|dressers?|recliners?)\b/, ['furniture']],
  [/\b(laptops?|headphones?|chargers?|hdmi|printers?|keyboards?|televisions?|tvs?)\b/, ['electronics']],
  [/\b(necklaces?|earrings?|bracelets?)\b/, ['jewelry']],
  [/\b(yarn|fabric|beads|embroidery|knitting needles)\b/, ['craft', 'fabric']],
  [/\b(candles?|gift baskets?|greeting cards?)\b/, ['gifts']],
  [/\b(guitars?|violins?|ukuleles?|drum sticks|drumsticks)\b/, ['music store']],
  [/\b(tents?|sleeping bags?|fishing rods?|kayaks?|footballs?|basketballs?|soccer balls?|skis?)\b/, ['sporting goods']],
];

/** What to look for, best first: the kinds of shop that sell such a thing, then the words themselves. */
function asksFor(text) {
  const at = SOLD_AT.filter(([things]) => things.test(String(text).toLowerCase())).flatMap(([, shops]) => shops);
  const said = searchWords.withoutFiller(text) || text;
  // "dog food" also says "dog", which a trainer and a licence office have in their names: only places that sell things.
  const any = !at.length && searchWords.namesAKind(said);
  return [...[...new Set(at)].map((q) => ({ q, groups: q === 'auto parts' ? ['auto'] : SELLS_THINGS })), { q: said, groups: any ? null : SELLS_THINGS }];
}

const tooOld = (date, now) => {
  const at = Date.parse(date || '');
  return Number.isFinite(at) && now.getTime() - at > STALE_YEARS * 365.25 * 24 * 60 * 60 * 1000;
};

async function look({ lat, lon, text, radiusMiles, businesses, now }) {
  // Lazily: the map's readers start their threads when they are loaded.
  const { listingsMatching } = require('../businessMap/reads');
  const { besides } = require('../businessMap/closest');
  const { listingCard } = require('../businessMap/listing');
  const asks = asksFor(text);
  const answers = await Promise.all(asks.map(({ q, groups }) => listingsMatching({
    q, center: { lat, lng: lon }, groups, want: READ, patient: true, now,
  })));

  const names = new Set();
  const near = answers.flatMap(({ listings }, i) => besides(listings, businesses)
    .filter((listing) => (!asks[i].groups || listing.group !== 'health' || SELLS_HEALTH.test(listing.category || ''))
      && !listing.serves_area && !listing.respelled && !listing.guess && Number.isFinite(listing.lat)
      // One that goes by its own address ("SE 165th Ave") has no name to look for.
      && !searchWords.readsAsAddress(listing.name) && listing.distance_m <= radiusMiles * METERS_A_MILE && listing.confidence >= LEAST_CONFIDENCE)
    .sort((a, b) => a.distance_m - b.distance_m))
    // The nearest one of a name: five of the same store are one suggestion.
    .filter((listing) => {
      const name = fold(listing.name);
      return !names.has(name) && names.add(name);
    })
    .slice(0, LOOKED_AT);

  const cards = await Promise.all(near.map(async (listing) => ({ listing, card: (await listingCard(listing.id))?.listing || null })));
  const shops = cards
    // No card: closed or hidden. No candidate to claim: somebody has.
    .filter(({ card }) => card && !card.serves_area && card.claim_candidate_id && !tooOld(card.source_date, now))
    .slice(0, SHOWN)
    .map(({ listing, card }) => ({
      id: card.id,
      name: card.name,
      category: card.category || null,
      group: card.group,
      street: card.street || null,
      city: card.city || null,
      lat: card.lat,
      lng: card.lng,
      distance_miles: Math.round((listing.distance_m / METERS_A_MILE) * 10) / 10,
      open_now: card.open_now ?? null,
      website: card.website || null,
      phone_e164: card.phone_e164 || null,
      listed_on: card.source_date || null,
    }));
  // Some of the places there were still being read: with nothing to show, that isn't "none".
  return { shops, unread: !shops.length && answers.some((answer) => answer.partly === true) };
}

/** Do the words ask for a kind of business ("dentist", "pizza place") rather than for a thing one sells? */
const namesABusiness = (text) => !SOLD_AT.some(([things]) => things.test(String(text).toLowerCase()))
  && searchWords.namesAKind(searchWords.withoutFiller(text) || text);

/**
 * The shops worth a look for `text` near a point: the kinds that sell such a thing first, nearest first within a kind.
 * Never throws: `unread` says they couldn't be read (or not in time), which is not the same as none.
 *
 * @param {{ lat: number, lon: number, text: string, radiusMiles: number, businesses?: object[], now?: Date }} args
 *   `businesses`: find_businesses_nearby's rows around the point, so none of them is listed a second time
 * @returns {Promise<{ shops: object[], unread: boolean }>}
 */
async function shopsFor({ lat, lon, text, radiusMiles, businesses = [], now = new Date() }) {
  let timer;
  try {
    return await Promise.race([
      look({ lat, lon, text, radiusMiles, businesses, now }),
      new Promise((resolve) => { timer = setTimeout(() => resolve({ shops: [], unread: true }), WAIT_MS); }),
    ]);
  } catch (err) {
    logger.warn('item search: nearby shops not read', { error: err.message });
    return { shops: [], unread: true };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { FEW, shopsFor, namesABusiness };
