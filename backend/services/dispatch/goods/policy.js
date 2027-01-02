'use strict';

/**
 * What may be put up as an item, and the fixed limits of 2C (spec §4 Sub-Wave 2C; contract addendum 2C.1). A fixed
 * server table: the model may suggest a category, it never decides what is allowed.
 */

const { LISTING_CATEGORIES, LISTING_CONDITIONS } = require('../../../constants/marketplace');

const MODES = ['item_sale', 'item_rent', 'item_borrow', 'item_free'];
// Money moves for these two: they sit behind real_world_dispatch_paid_goods as well.
const PAID_MODES = new Set(['item_sale', 'item_rent']);
// Out and back again.
const RETURN_MODES = new Set(['item_rent', 'item_borrow']);

// The marketplace's own list, minus what needs a title, a permit or a ticket transfer; "free" is a mode here.
const NOT_CATEGORIES = new Set(['vehicles', 'food_baked_goods', 'tickets_events', 'free_stuff']);
const CATEGORIES = LISTING_CATEGORIES.filter((key) => !NOT_CATEGORIES.has(key));
const CONDITIONS = LISTING_CONDITIONS;

const CATEGORY_LABELS = Object.freeze({
  furniture: 'Furniture', electronics: 'Electronics', clothing: 'Clothing', kids_baby: 'Kids and baby', tools: 'Tools',
  home_garden: 'Home and garden', sports_outdoors: 'Sports and outdoors', books_media: 'Books and media', collectibles: 'Collectibles',
  appliances: 'Appliances', plants_garden: 'Plants', pet_supplies: 'Pet supplies', arts_crafts: 'Arts and crafts', other: 'Something else',
});
const CONDITION_LABELS = Object.freeze({ new: 'New', like_new: 'Like new', good: 'Good', fair: 'Fair', for_parts: 'For parts' });
const MODE_LABELS = Object.freeze({ item_sale: 'Sell it', item_rent: 'Rent it out', item_borrow: 'Lend it', item_free: 'Give it away' });

const LIMITS = Object.freeze({
  open_items: 20,
  watches: 5,
  photos: 6,
  facts: 12,
  open_offers: 5, // the database's own cap on invites that are sent or quoted
  min_price_cents: 500,
  max_price_cents: 500000,
  max_deposit_cents: 50000,
  rental_days: 5,
  // A card hold lasts seven days at Stripe: pickup starts within five days of the offer, so there is room to finish.
  pickup_within_days: 5,
  // A paid item: a day less, so the hold (seven days at Stripe) outlives the pickup and the day after it.
  paid_pickup_within_days: 4,
  // A paid rental is back within this many days of the offer, for the same reason. Five and a half: the hold made
  // when it is paid for (never before the offer) must outlive the day it is due back and the day after it, with half
  // a day to spare (money.pay checks the same number).
  paid_back_within_days: 5.5,
  hold_release_after_days: 6,
  offer_hours: 48,
  pay_hours: 24,
  confirm_hours: 24,
  open_item_days: 60,
  watch_days: 30,
  retry_under_ask_hours: 12,
  owner_decline_wait_hours: 24,
  watch_radius_miles: { min: 1, max: 15, default: 5 },
});

// What may follow "wine" or "beer", "kitten" or "puppy" in the name of a thing that is not the drink or the animal.
const ALCOHOL_THINGS = 'racks?|glass(?:es)?|fridges?|coolers?|refrigerators?|chillers?|openers?|cabinets?|cellars?|barrels?|bottles?|stoppers?|decanters?|aerators?|mugs?|steins?|pong|signs?|taps?|crates?|carts?|holders?|totes?|buckets?|making|brewing|kits?|red|colou?red|garden|charms?|corks?|box(?:es)?|flutes?';
const PET_THINGS = 'carriers?|crates?|beds?|toys?|trees?|food|litter|collars?|leash(?:es)?|harness(?:es)?|gates?|pens?|playpens?|pads?|training|costumes?|books?|prints?|posters?|plush|mugs?|bowls?|doors?|stairs|clothes|sweaters?|heels';
const FUEL_TANK = '(?:propane|gas|fuel|butane|kerosene) (?:tanks?|cans?|cylinders?|canisters?|bottles?)';

// Things nobody may sell, rent, lend or give away here. Whole words, and the tool or toy that shares a word passes
// (a nail gun, a wine rack, a cigar box).
const NOT_ALLOWED = [
  ['weapons', /\b(?:(?<!\b(?:nail|glue|heat|staple|caulk|caulking|spray|grease|massage|nerf|water|squirt|toy|cap|price|label|tape|tattoo|radar|soldering|tufting) )guns?(?! ?metal| safe| rack)|firearms?|rifles?|shotguns?|pistols?|handguns?|revolvers?|ammo|ammunition|silencers?|suppressors?|tasers?|brass knuckles|switchblades?|crossbows?)\b/i],
  // The drink by its own name, not the rack, the glasses, the fridge or the empty bottle it goes in.
  ['alcohol', new RegExp(`\\b(?:liquor|whiskey|whisky|vodka|tequila|bourbon|moonshine|cognac|prosecco|six-?packs?|home-?brew(?:ed)?|hard (?:cider|seltzer)`
    + `|(?:bottles?|cases?|kegs?|cans?|packs?) of (?:beer|wine|champagne|cider|mead)`
    + `|(?:beer|wine|champagne|mead)(?!s? (?:${ALCOHOL_THINGS})\\b))\\b`, 'i')],
  ['tobacco', /\b(?:cigarettes?|cigars?(?! box)|tobacco|vapes?|vaping|e-?cigs?|nicotine|juul)\b/i],
  ['drugs', /\b(?:marijuana|cannabis|thc|kratom|prescription (?:meds?|medication|medicine|drugs?|pills?)|oxy(?:codone|contin)|adderall|xanax|insulin|ozempic|wegovy)\b/i],
  // The animal, not the carrier, the bed or the gate bought for one.
  ['animals', new RegExp(`\\b(?:(?:puppy|puppies|kittens?)(?! (?:${PET_THINGS})\\b)|live (?:animals?|chickens?|rabbits?|birds?|fish|reptiles?)|rehom(?:e|ing))\\b`, 'i')],
  ['recalled', /\b(?:recalled|recall notice|drop[- ]?side cribs?|cribs?\b[^.\n]{0,30}\bdrop[- ]?sides?|inclined sleeper)\b/i],
  // A fuel tank passes empty, never filled.
  ['hazard', new RegExp(`\\b(?:fireworks|explosives?|gasoline|pesticides?|asbestos|(?:full|filled) ${FUEL_TANK}|${FUEL_TANK}\\b[^.\\n]{0,20}\\b(?:full|filled))\\b`, 'i')],
];

/** The reason an item's words are not allowed, or null. */
function notAllowed(...texts) {
  const text = texts.filter((value) => typeof value === 'string').join('\n');
  for (const [reason, pattern] of NOT_ALLOWED) if (pattern.test(text)) return reason;
  return null;
}

// What follows a number that is a size or a count, never a house number: "1500 sq ft", "512 GB solid state drive",
// "3 bedroom 2 bath place". Every reading of words for a street address (here, the request's summary in ../scope.js,
// the assistant's own checks) leaves such a number alone.
const MEASURE_WORDS = 'sq|square|ft|foot|feet|in|inch|inches|yd|yards?|mm|cm|gb|tb|mb|kb|lbs?|pounds?|oz|kg|gal|gallons?|qt|quarts?|liters?|btu|watts?|volts?|amps?|hp|cc|psi'
  + '|pcs?|pieces?|packs?|x|by|beds?|bedrooms?|br|ba|baths?|bathrooms?|rooms?|drawers?|doors?|seats?|seater|model|coats?|percent|days?|hours?|hrs?|weeks?|months?|years?|times?|of|or|and|to';
const NOT_A_MEASURE = `(?!(?:${MEASURE_WORDS})\\b)`;
// Transform only the words (never the trailing \\b boundary) for case-sensitive street regexes.
const NOT_A_MEASURE_ANY_CASE = `(?!(?:${MEASURE_WORDS.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`)})\\b)`;

// Nothing an owner writes may carry a way to reach them or find the home: the handoff is arranged by the dispatch.
const STREET = '(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pl|place|ter|terrace|cir|circle|loop|pkwy|parkway|hwy|highway)';
// The same words in any case, written out letter by letter: the street words above must be capitalised and the
// suffix may not be, and an inline case switch ((?i:...)) is not in the Node 22 the servers run.
const STREET_ANY_CASE = STREET.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
const ELSEWHERE = 'facebook|fb|instagram|insta|ig|snapchat|snap|whats\\s?app|telegram|signal|messenger|tiktok|twitter|nextdoor|marketplace|craigslist|offerup|venmo|linkedin|discord';
const CONTACT = [
  /[a-z0-9._%+-]+\s*(?:@|\(at\)|\[at\])\s*[a-z0-9.-]+\s*(?:\.|\(dot\)|\[dot\])\s*[a-z]{2,}/i, // an email
  /(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/, // a phone number (a longer run of digits is a serial number)
  /\b(?:https?:\/\/|www\.)\S+/i, // a link
  /\b[a-z0-9-]+\.(?:com|net|org|io|co|me|app|us)\b/i, // a bare site name
  // A street address: a house number of three digits or more, or a shorter one before capitalised street words
  // ("12 Oak St"), so "12 drawers in the way" and "2 way radio" pass.
  new RegExp(`\\b\\d{3,6}\\s+${NOT_A_MEASURE}(?:[nsew]{1,2}\\.?\\s+)?(?:[a-z0-9']+\\s+){1,3}${STREET}\\b`, 'i'),
  new RegExp(`\\b\\d{1,2}\\s+${NOT_A_MEASURE_ANY_CASE}(?:[NSEW]{1,2}\\.?\\s+)?(?:[A-Z][a-z0-9']*\\s+){1,3}${STREET_ANY_CASE}\\b`),
  /\b(?:text|call|dm|message|whats\s?app|venmo|zelle|cash\s?app|paypal|telegram|signal) me\b/i,
  // "find me on …", "my …": the places people name to be found.
  new RegExp(`\\b(?:(?:find|add|reach|contact|follow|look) (?:me )?(?:up )?on|my) (?:${ELSEWHERE})\\b`, 'i'),
  // A phone number spelled out ("five five five 0142"): three digit words or more in a row.
  /(?:\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b[\s,.-]*){3,}/i,
  /(?:^|\s)@[a-z0-9_.]{3,}/i, // a handle
];

/** Whether words an owner wrote carry contact details or a street address. */
function hasContactDetails(...texts) {
  const text = texts.filter((value) => typeof value === 'string').join('\n');
  return CONTACT.some((pattern) => pattern.test(text));
}

const isMode = (value) => MODES.includes(value);

/** Where a paused item stood before its problem was reported (kept with the problem), for putting it back. */
function stoodAt(row) {
  const from = row.completion_proof?.problem?.from;
  if (['scheduled', 'changed', 'in_motion', 'reported_done'].includes(from)) return from;
  // An older note without it: out, for something that comes back and was collected; else booked.
  return RETURN_MODES.has(row.route_mode) && row.completion_proof?.received ? 'in_motion' : 'scheduled';
}
/** A problem opened by the card's bank (a dispute): decided by the bank and the Pantopus team, never by a tap. */
const disputed = (row) => row.completion_proof?.problem?.kind === 'dispute';
/**
 * Whether the two may settle a rental's deposit between themselves: it is paused over a problem that came up once it
 * was out (or reported back), before anything was confirmed, and not over a bank's dispute.
 */
const depositSettleable = (row) => row.status === 'needs_attention' && row.route_mode === 'item_rent' && row.deposit_cents > 0 && !row.confirmed_at
  && !disputed(row) && !row.completion_proof?.giving_back && ['in_motion', 'reported_done'].includes(stoodAt(row));
/**
 * A rental's deposit rides inside the amount an offer row and the dispatch keep (the database wants a deposit within
 * the price): the row's amount is the rent plus the deposit, and the rent alone is this.
 */
const feeOf = (mode, totalCents, depositCents) => (mode === 'item_rent' ? Math.max(0, (Number(totalCents) || 0) - (Number(depositCents) || 0)) : Number(totalCents) || 0);
const isPaid = (mode) => PAID_MODES.has(mode);
const comesBack = (mode) => RETURN_MODES.has(mode);
/** How many days ahead a pickup of this mode may start. */
const pickupDays = (mode) => (PAID_MODES.has(mode) ? LIMITS.paid_pickup_within_days : LIMITS.pickup_within_days);

/** From its pickup time on (or the one before it, while another is asked for) somebody may have it already. */
function pickupBegan(row) {
  return [row.scheduled_start_at, row.status === 'changed' ? row.scope_packet?.window_ask?.previous?.start_at : null].some((at) => at && Date.parse(at) <= Date.now());
}

module.exports = {
  MEASURE_WORDS, NOT_A_MEASURE, MODES, PAID_MODES, RETURN_MODES, CATEGORIES, CONDITIONS, LIMITS, CATEGORY_LABELS, CONDITION_LABELS, MODE_LABELS,
  notAllowed, hasContactDetails, isMode, isPaid, comesBack, pickupDays, feeOf, stoodAt, disputed, depositSettleable,
  pickupBegan,
};
