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

function priceWords({ min_price: min, max_price: max }) {
  if (min && max != null) return `${dollars(min)} to ${dollars(max)}`;
  if (min) return `${dollars(min)} and up`;
  return max != null ? `Up to ${dollars(max)}` : null;
}

/** The filters in words: ["Furniture", "Free"]. */
function filterWords(filters) {
  return [...new Set([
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

module.exports = { CATEGORY_LABELS: CATEGORY, searchWords };
