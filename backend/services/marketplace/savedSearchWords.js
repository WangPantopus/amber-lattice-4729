'use strict';

/**
 * A saved search for items in words: its name and what it looks for. For its row in Saved (services/saved/savedList.js)
 * and its alert (savedSearchService.js).
 */

// As the apps name them (frontend/packages/ui-utils/src/marketplace-contract.ts).
const CATEGORY = {
  furniture: 'Furniture', electronics: 'Electronics', clothing: 'Clothing', kids_baby: 'Kids & Baby', tools: 'Tools',
  home_garden: 'Home & Garden', sports_outdoors: 'Sports & Outdoors', vehicles: 'Vehicles', books_media: 'Books & Media',
  collectibles: 'Collectibles', appliances: 'Appliances', free_stuff: 'Free Stuff', food_baked_goods: 'Food & Baked Goods',
  plants_garden: 'Plants & Garden', pet_supplies: 'Pet Supplies', arts_crafts: 'Arts & Crafts',
  tickets_events: 'Tickets & Events', other: 'Other',
};
const LAYER = { goods: 'Goods', gigs: 'Skills & Tasks', rentals: 'Rentals', vehicles: 'Vehicles' };

const dollars = (value) => `$${Number(value).toLocaleString('en-US')}`;
/** "Sat, Jan 3" of a day kept as 2027-01-03. */
const dayWords = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** What a watch on one exact item waits for (exactWatches.js). */
function wishWords({ wish, cents, day }) {
  if (wish === 'price') return `Total of $${(cents / 100).toFixed(2)} or less, with tax`;
  return wish === 'pickup' ? `A pickup time on ${dayWords(day)}` : 'Back in stock';
}

function priceWords({ min_price: min, max_price: max }) {
  if (min && max != null) return `${dollars(min)} to ${dollars(max)}`;
  if (min) return `${dollars(min)} and up`;
  return max != null ? `Up to ${dollars(max)}` : null;
}

/** The filters in words: ["Furniture", "Free"]. */
function filterWords(filters) {
  const { exact } = filters;
  if (exact) return [exact.picked, exact.shop_name ? `At ${exact.shop_name}` : null, wishWords(exact)].filter(Boolean);
  return [...new Set([
    filters.shops ? 'From shops or people near you' : null,
    CATEGORY[filters.category], LAYER[filters.layer], filters.is_free ? 'Free' : null, filters.is_wanted ? 'Wanted' : null,
    priceWords(filters),
  ].filter(Boolean))];
}

/** `name`: what the person called it, or its words, or its filters. `details`: what the name leaves out. */
function searchWords({ label, query, filters }) {
  const words = filterWords(filters || {});
  if (label) return { name: label, details: query ? [`“${query}”`, ...words] : words };
  if (query) return { name: query, details: words };
  return { name: words.join(', ') || null, details: [] };
}

/** A shop watch looks for this long unless its owner chose otherwise (`filters.days`). Starting it again is the only way it goes on. */
const WATCH_DAYS = 30;
const MOST_WATCH_DAYS = 90;
/** When a shop watch ends, as a Date; null for any other saved search. One for a pickup day ends with that day (`filters.until`). */
function watchEnds(search) {
  if (!search?.filters?.shops) return null;
  const days = Math.min(Number(search.filters.days) || WATCH_DAYS, MOST_WATCH_DAYS);
  return new Date(Math.min(Date.parse(search.created_at) + days * 24 * 60 * 60 * 1000, Date.parse(search.filters.until) || Infinity));
}
/** Its time is up or, for one on an exact item, it told what it was for (`filters.told`). */
const hasEnded = (search, now = Date.now()) => {
  const ends = watchEnds(search);
  return ends !== null && (ends.getTime() <= now || Boolean(search.filters.told));
};
/** A shop watch that tells nothing: it has ended, or it never got its place (`filters.held`, watchPlaces.js). */
const watchIsOver = (search, now = Date.now()) => hasEnded(search, now) || Boolean(search?.filters?.shops && search.filters.held);

module.exports = { CATEGORY_LABELS: CATEGORY, WATCH_DAYS, MOST_WATCH_DAYS, wishWords, searchWords, watchEnds, hasEnded, watchIsOver };
