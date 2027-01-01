'use strict';

/**
 * Finding what businesses sell (Wave D, pillar 4): the catalog items that match what a person typed, for the item
 * search, for `matched_items` on business search and the map, and for the Moment chip and the coupon target that open
 * a storefront.
 *
 * Matching is the catalog's own text index (search_tsv: name first, then tags, then description). Order is by how well
 * the words match, then what can be bought now, then distance. Nothing a business pays for changes it.
 *
 * An item can be ordered only while its business has ordering on (BusinessProfile.commerce_settings.ordering_enabled),
 * so `is_orderable` here is the item's own switch and the business's together. Stock is `in_stock` alone, by the rule the
 * shop's own page and the bag use (businessCommerce/storefront.js): how many are left never leaves the server.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { money, readByIds } = require('./businessMoney/shared');
const { inStock, oldCount } = require('./businessCommerce/storefront');
const { askedTime } = require('./businessDiscovery/askedTime');
const { askedOf, saysSo } = require('./businessDiscovery/saysSo');

const MIN_Q = 2;
const MAX_Q = 80;
const MATCH_COLUMNS = 'id, business_user_id, name, description, kind, price_cents, price_max_cents, price_unit, image_url, tags, modifiers, is_orderable, in_stock, track_inventory, stock_quantity, details, sort_order, available_at_location_ids, prep_minutes, fulfillment_modes, external_provider, last_synced_at, updated_at';
const KINDS = ['service', 'product', 'menu_item', 'class', 'rental', 'membership', 'donation', 'event', 'other'];
// Things somebody takes away. The rest is done for them, somewhere or at theirs.
const PICKED_UP = ['product', 'menu_item'];
const MAX_MATCHES_A_CHUNK = 400;

/** What was typed, as a search text; null when it is too short or too long to search by. */
function searchText(q) {
  const text = String(q == null ? '' : q).replace(/\s+/g, ' ').trim();
  return text.length >= MIN_Q && text.length <= MAX_Q ? text : null;
}

// "under $40", "up to 40 dollars", "$40 or less". Without a word for money it is no price: "shoes under 12 months".
const AMOUNT = '((?:\\d{1,3}(?:,\\d{3})+|\\d{1,6})(?:\\.\\d{1,2})?)';
const SUM = `(?:\\$ ?${AMOUNT}|${AMOUNT} ?(?:dollars?|bucks))(?![\\d.,]*\\d)`;
const LESS_THAN = new RegExp(`\\b(?:for )?(?:under|below|less than|cheaper than) ${SUM}`, 'i');
const AT_MOST = [new RegExp(`\\b(?:for )?(?:up to|at most|no more than|max(?:imum)?) ${SUM}`, 'i'), new RegExp(`(?:\\bfor )?${SUM} (?:or less|or under|or below|max(?:imum)?|at most|tops)\\b`, 'i')];

/**
 * A price limit typed with the words: { words, mostCents }. "Under $40" is $39.99 at most, "up to $40" is $40.00.
 * mostCents is null without one, and where nothing but the limit was typed.
 */
function priceLimit(text) {
  const typed = String(text || '');
  if (!/\d/.test(typed)) return { words: typed, mostCents: null };
  const less = LESS_THAN.exec(typed);
  const found = less || AT_MOST.map((says) => says.exec(typed)).find(Boolean);
  const words = found ? typed.replace(found[0], ' ').replace(/\s+/g, ' ').trim() : typed;
  if (!found || words.length < MIN_Q) return { words: typed, mostCents: null };
  return { words, mostCents: Math.round(Number((found[1] || found[2]).replace(/,/g, '')) * 100) - (less ? 1 : 0) };
}

/** The thing alone: what was typed, without a price limit and without a time it is wanted by. */
const thingIn = (text) => priceLimit(askedTime(text).words).words;
/** The same without a day it is wanted on either, for the searches that answer for a day (businessDiscovery/publicItemSearch.js). */
const soughtIn = (text) => priceLimit(askedTime(text, { days: true }).words).words;

// What somebody says is wrong at home, or who they'd call for it, and the jobs that put it right as a business lists
// them: "plumber" and "dripping faucet" find "Leaky faucet, $120".
const JOBS = [
  [/\b(plumb\w*|drip\w*|leak\w*|faucets?|taps?|toilets?|clog\w*|drains?|pipes?)\b/, ['plumbing', 'plumber', 'faucet', 'toilet', 'drain', 'pipe', 'leak', 'leaky']],
  [/\b(electric\w*|outlets?|wiring|breakers?|light switch\w*)\b/, ['electrician', 'electrical', 'outlet', 'wiring', 'breaker']],
  [/\b(mow\w*|lawns?|yard|hedges?|rak(e|ing)|landscap\w*|gardener\w*)\b/, ['lawn', 'mowing', 'yard', 'hedge', 'landscaping', 'gardening']],
  [/\b(maids?|housekeep\w*|house ?clean\w*|cleaning lady)\b/, ['house cleaning', 'cleaning', 'housekeeping']],
];

/** The words an item search looks for: what was typed, without its limits, or a job that puts the same thing right. */
function lookFor(text) {
  const words = soughtIn(text);
  const said = words.toLowerCase();
  const jobs = JOBS.filter(([says]) => says.test(said)).flatMap(([, also]) => also);
  return jobs.length ? [words, ...jobs].join(' or ') : words;
}

/** The kinds asked for ("product,menu_item"), unknown ones dropped; null for no filter. */
function parseKinds(value) {
  const asked = String(value || '').split(',').map((k) => k.trim()).filter((k) => KINDS.includes(k));
  return asked.length ? [...new Set(asked)] : null;
}

/** How well an item's own words carry the search: 3 its name (and the choice that was asked for) has every word, 2 some, 1 a tag does, 0 the description. */
function textRank(item, text) {
  const words = soughtIn(text).toLowerCase().split(' ').filter(Boolean);
  const name = [item.name, item.choice].filter(Boolean).join(' ').toLowerCase();
  // "loaves" finds "loaf" in the index; here a word counts by its first letters.
  const stem = (word) => (word.length > 4 ? word.slice(0, word.length - 2) : word);
  const inName = words.filter((word) => name.includes(stem(word))).length;
  if (words.length && inName === words.length) return 3;
  if (inName > 0) return 2;
  const tags = (item.tags || []).join(' ').toLowerCase();
  return words.some((word) => tags.includes(stem(word))) ? 1 : 0;
}

/**
 * The active items of these businesses that match the text. `orderableOnly` and `inStockOnly` are asked of the database.
 * `literal`: the words as they were typed, a day's name included. Where a day and no thing was asked for, everything that could be picked up.
 * `itemIds`: only these items, all of them that match. A price limit in the text is kept: an item without a price can't be
 * said to fit it. `withChoices`: only items that come in several sizes or the like. "Gluten free" or "vegan": only what says so itself (businessDiscovery/saysSo.js). Throws when the catalog can't be read.
 */
async function matchItems(businessIds, text, { kinds = null, orderableOnly = false, inStockOnly = false, itemIds = null, literal = false, withChoices = false } = {}) {
  if (!businessIds.length) return [];
  const { mostCents } = priceLimit(text);
  const { anything } = askedTime(text, { days: true });
  const said = askedOf(text);
  const rows = await readByIds(itemIds || businessIds, (ids) => {
    let query = supabaseAdmin.from('BusinessCatalogItem').select(MATCH_COLUMNS)
      .in(itemIds ? 'id' : 'business_user_id', ids).eq('status', 'active');
    query = anything ? query.in('kind', PICKED_UP) : query.textSearch('search_tsv', literal ? text : lookFor(text), { type: 'websearch', config: 'english' });
    if (kinds) query = query.in('kind', kinds);
    if (withChoices) query = query.neq('modifiers', '[]');
    if (mostCents != null) query = query.lte('price_cents', mostCents);
    // Asked of the database, not sorted out afterwards: a chunk's row cap must not be spent on items nobody can order.
    if (orderableOnly) query = query.eq('is_orderable', true);
    // The same for what is sold out, by the rule the storefront itself uses (businessCommerce/storefront.js inStock):
    // not marked sold out, and where a count is kept, more than none left.
    if (inStockOnly) query = query.not('in_stock', 'is', false).or('track_inventory.not.is.true,stock_quantity.is.null,stock_quantity.gt.0');
    return query.order('sort_order').limit(MAX_MATCHES_A_CHUNK);
  });
  return said.length ? rows.filter((item) => saysSo(item, said)) : rows;
}

/** Which of these businesses take orders (their own setting). Throws when it can't be read. */
async function orderingOn(businessIds) {
  const rows = await readByIds(businessIds, (ids) => supabaseAdmin.from('BusinessProfile')
    .select('business_user_id, commerce_settings').in('business_user_id', ids));
  return new Set(rows.filter((row) => row.commerce_settings?.ordering_enabled === true).map((row) => String(row.business_user_id)));
}

/**
 * Which of these businesses people can order from: they take orders and at least one item on their page can be ordered.
 * Throws when it can't be read.
 */
async function takingOrders(businessIds) {
  const on = [...await orderingOn(businessIds)];
  if (!on.length) return new Set();
  // One item each: a shop's thousand would use up the rows one read may answer and hide the next shop's.
  const rows = await readByIds(on, (ids) => supabaseAdmin.from('User')
    .select('id, items:BusinessCatalogItem!BusinessCatalogItem_business_user_id_fkey(id)').in('id', ids)
    .eq('items.status', 'active').eq('items.is_orderable', true).limit(1, { referencedTable: 'items' }));
  return new Set(rows.filter((row) => row.items?.length).map((row) => String(row.id)));
}

/** Which of these items have a live online booking type. A read that fails answers none. */
async function bookableIds(itemIds) {
  // eslint-disable-next-line global-require
  if (!itemIds.length || !require('./scheduling/schedulingShared').schedulingOn()) return new Set();
  try {
    const rows = await readByIds(itemIds, (ids) => supabaseAdmin.from('EventType')
      .select('catalog_item_id, page:page_id(is_live, is_paused)').eq('owner_type', 'business').eq('is_active', true).eq('visibility', 'public')
      .in('catalog_item_id', ids));
    return new Set(rows.filter((row) => row.page?.is_live === true && !row.page.is_paused).map((row) => String(row.catalog_item_id)));
  } catch (_) {
    return new Set();
  }
}

// The apps show the price whole beside a name that gives way: a long choice may not push the name out.
const CHOICE_SHOWN = 16;
const shownChoice = (choice) => (choice.length > CHOICE_SHOWN ? `${choice.slice(0, CHOICE_SHOWN - 1).trimEnd()}…` : choice);

/** An item's price in words: "$12.00", "$3.99/lb", "$50.00 – $150.00/hour", "$15.00 · Large" in a choice that was asked for; null without one. */
function priceText(item) {
  if (item.price_cents == null) return null;
  const upTo = item.price_max_cents > item.price_cents ? ` – ${money(item.price_max_cents)}` : '';
  return `${money(item.price_cents)}${upTo}${item.price_unit ? `/${item.price_unit}` : ''}${item.choice ? ` · ${shownChoice(item.choice)}` : ''}`;
}

/** One matched item as a card shows it (contract §6.2 `matched_items`). */
function card(item, { ordering, bookable }) {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    price_cents: item.price_cents ?? null,
    price_text: priceText(item),
    image_url: item.image_url || null,
    is_orderable: item.is_orderable === true && ordering.has(String(item.business_user_id)),
    in_stock: inStock(item),
    bookable: bookable.has(String(item.id)),
  };
}

const best = (text) => (a, b) => textRank(b, text) - textRank(a, text)
  || Number(b.is_orderable === true && inStock(b)) - Number(a.is_orderable === true && inStock(a))
  || Number(oldCount(a)) - Number(oldCount(b))
  || (a.sort_order || 0) - (b.sort_order || 0);

/**
 * For business search and the map: business id → its best matching items (at most `perBusiness`). A business with no
 * match is absent from the map. Throws when the catalog can't be read, so a caller can leave the key out.
 */
async function matchedItemsFor(businessIds, text, perBusiness = 3) {
  // Wanted by a time: which of them can be ready by then is item search's to say (businessDiscovery/readyBy.js), so none is offered here.
  const { time } = askedTime(text, { days: true });
  if (time && !time.on) return new Map();
  // For a day the same, but a service is still what they look for: whether it is free then is seen where it is booked.
  const items = (await matchItems(businessIds, text)).filter((item) => !time || !PICKED_UP.includes(item.kind));
  const byBusiness = new Map();
  for (const item of items.sort(best(text))) {
    const key = String(item.business_user_id);
    if (!byBusiness.has(key)) byBusiness.set(key, []);
    if (byBusiness.get(key).length < perBusiness) byBusiness.get(key).push(item);
  }
  const shown = [...byBusiness.values()].flat();
  const [ordering, bookable] = await Promise.all([orderingOn([...byBusiness.keys()]), bookableIds(shown.map((item) => item.id))]);
  return new Map([...byBusiness].map(([businessId, list]) => [businessId, list.map((item) => card(item, { ordering, bookable }))]));
}

module.exports = { MIN_Q, MAX_Q, KINDS, PICKED_UP, soughtIn, searchText, priceLimit, thingIn, lookFor, parseKinds, textRank, matchItems, orderingOn, takingOrders, bookableIds, priceText, card, matchedItemsFor };
