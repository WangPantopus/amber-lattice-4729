'use strict';

/**
 * Item search's own read, shared by GET /api/businesses/items/search (routes/businessItemSearch.js), the items in
 * global search and the public MCP server (backend/mcp): the things published businesses near a point sell that match
 * what a person typed.
 *
 * Who is searched: published businesses with a main location or public storefront in the radius. The directory
 * read still measures a business that keeps its address private to the point it shows, to the
 * nearest 100 m, and nothing here carries an address or coordinates. A thing of a shop with several places is as far as the
 * nearest one that sells it (itemPlaces.js), and past the radius it isn't here. Order: best text match, then what can be
 * bought now, then what hasn't an old count, then nearest. Nothing paid. How many are left of an item never leaves the
 * server: `in_stock`, and `stock_unsure` for a count nobody touched for a while, by the rule of the shop's own page.
 *
 * The read itself knows nobody. A caller acting for a signed-in person hands in the businesses to leave out
 * (`viewerExclusions`: the ones they blocked or are blocked by, and their own); a public caller hands in none.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { PANTOPUS_VERIFIED_STATUSES } = require('../../utils/businessConstants');
const { MILES_TO_METERS } = require('../../utils/discoveryScoring');
const { timezoneFromCoordinates } = require('../../utils/timezone');
const { inStock, lowStock, oldCount } = require('../businessCommerce/storefront');
const { ASKABLE_KINDS } = require('../quotes/askForQuote');
const storefrontItems = require('../storefrontItems');
const { insideActiveWindow } = require('./publicSearch');
const { readByIds } = require('../businessMoney/shared');
const { askedTime, windowOf } = require('./askedTime');
const byChoice = require('./byChoice');
const itemPlaces = require('./itemPlaces');
const nearbyShops = require('./nearbyShops');
const { readyBy } = require('./readyBy');
const saysSo = require('./saysSo');

const DEFAULT_RADIUS_MILES = 10;
const MAX_RADIUS_MILES = 30;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_RESULTS = 200;
const MAX_BUSINESSES = 1000;
// Asked for no thing, "what can I still get on Saturday?": so many of one shop, so that the next one is seen too.
const A_SHOP = 3;

/** What is said of when it can be picked up (readyBy.js), and until when it can be ordered for then. */
const whenOf = ({ text, day, order_by: until, order_by_text: untilText }) => ({ ready_text: text, ready_on: day, ...(until ? { order_by: until, order_by_text: untilText } : {}) });

/** The businesses this person is on the team of: they don't shop their own counter. */
async function ownBusinessIds(userId) {
  const { data, error } = await supabaseAdmin.from('BusinessTeam').select('business_user_id').eq('user_id', userId).eq('is_active', true);
  if (error) throw new Error(error.message);
  return new Set((data || []).map((row) => String(row.business_user_id)));
}

/**
 * The businesses a signed-in person's search leaves out: those they blocked or are blocked by, and their own.
 * Throws when either cannot be read (the block check throws `BLOCK_CHECK_UNAVAILABLE`), so a search never shows a
 * blocked business because a read failed.
 *
 * @param {string} userId
 * @returns {Promise<Set<string>>} business ids, as strings
 */
async function viewerExclusions(userId) {
  const [blocked, own] = await Promise.all([
    // eslint-disable-next-line global-require
    require('../blockService').blockedUserIds(userId),
    ownBusinessIds(userId),
  ]);
  return new Set([...blocked, ...own].map(String));
}

// The directory says each business's nearest place, which may sell nothing. The item search takes the storefronts
// in the same radius, grouping each shop once before the limit. No private point comes back.
async function nearbyLocations(lat, lon, radius, excluded) {
  const { data, error } = await supabaseAdmin.rpc('item_search_locations', {
    p_center_lat: lat, p_center_lon: lon, p_radius_meters: radius,
    p_excluded: [...excluded], p_limit: MAX_BUSINESSES,
  });
  // A rolling upgrade can still have the primary-only database.
  if (error && ['PGRST202', '42883'].includes(error.code) && error.message?.includes('item_search_locations')) return null;
  if (error) throw new Error(error.message);
  return new Map(data.map(({ business_user_id: id, location_ids: ids }) => [id, new Set(ids)]));
}

// A nearby branch can belong to a shop absent from the directory's first page.
// Read only the public card fields. Distance, town and hours come from the selling branch.
async function branchProfiles(ids) {
  const [shops, accounts] = await Promise.all([
    readByIds(ids, (some) => supabaseAdmin.from('BusinessProfile')
      .select('business_user_id, business_type, verification_status, active_from, active_until')
      .eq('is_published', true).in('business_user_id', some)),
    readByIds(ids, (some) => supabaseAdmin.from('User')
      .select('id, username, name, profile_picture_url, average_rating, review_count')
      .eq('account_type', 'business').in('id', some)),
  ]);
  const users = new Map(accounts.map((row) => [row.id, row]));
  return shops.filter((row) => users.has(row.business_user_id))
    .map((row) => ({ ...row, ...users.get(row.business_user_id) }));
}

/**
 * Search what the published businesses near a point sell.
 *
 * @param {object} args
 * @param {number} args.lat           centre latitude
 * @param {number} args.lon           centre longitude
 * @param {string} args.text          what was typed, already through storefrontItems.searchText (2–80 characters). A day in it is understood, also
 *   without a thing: "what can I still get on Saturday?" lists what can be ordered for then
 * @param {number} [args.radiusMiles=10]  clamped by the caller (the route allows 0.5–30)
 * @param {string[]|null} [args.kinds]    from storefrontItems.parseKinds; null for every kind
 * @param {boolean} [args.orderableOnly=false]  only what can be ordered now from a business that takes orders
 * @param {boolean} [args.inStockOnly=false]    leave out what is sold out
 * @param {number} [args.page=1]
 * @param {number} [args.pageSize=20]
 * @param {number|null} [args.withinDays]  only what can be ordered and picked up from now on within so many days, whatever the words say of a time
 * @param {string[]|null} [args.itemIds]  only these items, every one of them that matches
 * @param {number} [args.most=200]  how many of the best are kept in all
 * @param {boolean} [args.withShops=false]  when the first page has little that can still be had, also name a few shops near
 *   the point that may carry it (nearbyShops.js): `shops`, or `shops_unread: true` when they couldn't be read
 * @param {Set<string>|Promise<Set<string>>|null} [args.exclude]  business ids to leave out (viewerExclusions), or a
 *   promise of them so they are read beside the businesses; null for a public read
 * @returns {Promise<{ items: object[], total: number, page: number, page_size: number, has_more: boolean, few: boolean }>} the
 *   body of GET /api/businesses/items/search. Each item: id, name, description, kind, price_cents, price_text,
 *   image_url, is_orderable, in_stock, says_so_text (to be shown with it, when "gluten free" or "vegan" was asked for: only the shop says so),
 *   stock_unsure and low_stock (only when it is), ready_text and ready_on, its date there (only where the words name a time or a day), with it
 *   order_by and order_by_text where it is a pickup time, bookable,
 *   can_ask_quote, business { id, name, username, logo_url, verified, average_rating, review_count, distance_miles, open_now,
 *   town, ordering_enabled }, and for a shop with several places
 *   `location` { id, name }: the nearest that sells it, which `distance_miles` and `open_now` are about. `few`: fewer than three of all of them can
 *   still be had; then `names_business` when the words ask for a kind of business, not for a thing.
 * @throws when the businesses, the catalog or `exclude` cannot be read
 */
async function searchItems({
  lat, lon, text, radiusMiles = DEFAULT_RADIUS_MILES, kinds = null, orderableOnly = false, inStockOnly = false,
  page = 1, pageSize = DEFAULT_PAGE_SIZE, withShops = false, withinDays = null, itemIds = null, most = MAX_RESULTS, exclude = null,
}) {
  const leftOut = (await exclude) || new Set();
  const radius = Math.round(radiusMiles * MILES_TO_METERS);
  const [{ data: nearby, error: nearbyError }, locations] = await Promise.all([
    supabaseAdmin.rpc('find_businesses_nearby', {
      p_center_lat: lat, p_center_lon: lon, p_radius_meters: radius,
      p_viewer_home_id: null, p_categories: null, p_rating_min: null, p_limit: MAX_BUSINESSES, p_entity_types: null,
    }),
    nearbyLocations(lat, lon, radius, leftOut),
  ]);
  if (nearbyError) throw new Error(nearbyError.message);
  const main = new Map((nearby || []).map((row) => [row.business_user_id, row]));
  const candidates = locations ? [...locations.keys()] : [...main.keys()];
  const missing = candidates.filter((id) => !main.has(id) && !leftOut.has(id));
  const additional = new Map((await branchProfiles(missing)).map((row) => [row.business_user_id, row]));

  // The shops nearby are looked up by the thing alone: "up to $40" is no kind of shop.
  const asked = askedTime(text, { days: true });
  const now = new Date();
  const businesses = new Map();
  for (const id of candidates) {
    const row = main.get(id) || additional.get(id);
    if (!row || leftOut.has(id) || !insideActiveWindow(row, now)) continue;
    businesses.set(id, row);
  }

  const ids = [...businesses.keys()];
  const ordering = await storefrontItems.orderingOn(ids);
  // Only what can be ordered: only the businesses that take orders are asked, and only for their orderable items.
  // What is sold out is left out by the database too, so it never uses up the rows one read may answer.
  const { anything = false } = asked;
  const only = anything || orderableOnly;
  const lookFor = (words, more) => storefrontItems.matchItems(only ? ids.filter((id) => ordering.has(id)) : ids, words, { kinds, orderableOnly: only, inStockOnly: anything || inStockOnly, itemIds, ...more });
  const look = (more) => lookFor(text, more);
  // "Taco Tuesday" is what some shop calls a thing: then the day is its name, not when it is wanted.
  const named = asked.time?.loose && !anything ? (await look({ literal: true })).filter((item) => String(item.name || '').toLowerCase().includes(asked.time.day)) : [];
  const time = named.length ? null : asked.time;
  const thing = named.length ? text : storefrontItems.soughtIn(text);
  const matches = named.length || anything ? (named.length ? named : await look()) : await byChoice.withChoices(await look(), { look: lookFor, text });
  const placeOf = await itemPlaces.placesOf(matches, { lat, lon, locations, directory: main });
  // Sold at none of the shop's places any more, there is nowhere to pick it up (as the shop's page has it).
  const canOrder = (item) => item.is_orderable === true && ordering.has(String(item.business_user_id)) && !placeOf(item)?.nowhere;
  const distance = (item) => placeOf(item)?.meters ?? (parseInt(businesses.get(String(item.business_user_id))?.distance_meters, 10) || 0);
  const fitting = matches
    .filter((item) => businesses.has(String(item.business_user_id)) && (!orderableOnly || canOrder(item))
      && !placeOf(item)?.outside
      && (placeOf(item)?.meters ?? 0) <= radiusMiles * MILES_TO_METERS
      && (!inStockOnly || inStock(item)))
    .sort((a, b) => storefrontItems.textRank(b, text) - storefrontItems.textRank(a, text)
      || Number(canOrder(b) && inStock(b)) - Number(canOrder(a) && inStock(a))
      || Number(oldCount(a)) - Number(oldCount(b))
      || distance(a) - distance(b)
      || String(a.id).localeCompare(String(b.id)));
  // Wanted by a time, or on a day: only what can be ordered and be ready then, and at the place that can. A service isn't picked up:
  // it is listed for a day too, and whether it is free then is seen where it is booked.
  const clock = (time || withinDays) && DateTime.fromJSDate(now, { zone: timezoneFromCoordinates(lat, lon, 'America/Los_Angeles') });
  const window = withinDays ? { from: clock, by: clock.plus({ days: withinDays }) } : time && windowOf(time, clock);
  const ready = clock && (window ? await readyBy(fitting.filter((item) => canOrder(item) && inStock(item)), {
    ...window, now: clock, placesAt: (item) => placeOf.toPickUp(item).filter((place) => (place.meters ?? 0) <= radiusMiles * MILES_TO_METERS),
  }) : new Map());
  const done = (item) => Boolean(time?.on) && !storefrontItems.PICKED_UP.includes(item.kind);
  const listed = new Map();
  const roomFor = (item) => {
    if (!anything) return true;
    listed.set(item.business_user_id, (listed.get(item.business_user_id) || 0) + 1);
    return listed.get(item.business_user_id) <= A_SHOP;
  };
  const ranked = (ready ? fitting.filter((item) => (ready.has(item.id) || done(item)) && roomFor(item)) : fitting).slice(0, most);
  const placeFor = (item) => (ready?.has(item.id) && placeOf(item)?.id ? ready.get(item.id).place : placeOf(item));

  // What is sold out, or sold nowhere any more, is listed, but it is no answer to somebody who wants one.
  const few = ranked.filter((item) => inStock(item) && !placeOf(item)?.nowhere).length < nearbyShops.FEW;
  const shown = ranked.slice((page - 1) * pageSize, page * pageSize);
  // The directory's hours are those of the shop's nearest place.
  const needsHours = (item) => placeFor(item)?.id && main.get(item.business_user_id)?.location_id !== placeFor(item).id;
  const [bookable, open, near] = await Promise.all([
    storefrontItems.bookableIds(shown.map((item) => item.id)),
    itemPlaces.openAt(shown.filter(needsHours).map(placeFor)),
    withShops && few && page === 1 && !anything ? nearbyShops.shopsFor({ lat, lon, text: thing, radiusMiles, businesses: nearby || [], now }) : null,
  ]);
  const said = saysSo.textFor(text);
  const items = shown.map((item) => {
    const business = businesses.get(String(item.business_user_id));
    const orderable = canOrder(item);
    const place = placeFor(item)?.id ? placeFor(item) : null;
    const isBookable = bookable.has(String(item.id));
    return {
      id: item.id,
      name: item.name,
      description: item.description || null,
      kind: item.kind,
      price_cents: item.price_cents ?? null,
      price_text: storefrontItems.priceText(item),
      image_url: item.image_url || null,
      is_orderable: orderable,
      in_stock: inStock(item),
      ...(oldCount(item) ? { stock_unsure: true } : {}),
      ...(said ? { says_so_text: said } : {}),
      // By the rule of the shop's own page; how many they are stays there.
      ...(lowStock(item) && !oldCount(item) ? { low_stock: true } : {}),
      ...(ready?.has(item.id) ? whenOf(ready.get(item.id)) : {}),
      bookable: isBookable,
      can_ask_quote: ASKABLE_KINDS.includes(item.kind),
      business: {
        id: business.business_user_id,
        name: business.name,
        username: business.username,
        logo_url: business.profile_picture_url || null,
        verified: PANTOPUS_VERIFIED_STATUSES.has(business.verification_status),
        average_rating: parseFloat(business.average_rating) || null,
        review_count: parseInt(business.review_count, 10) || 0,
        distance_miles: Math.round(((place?.meters ?? distance(item)) / MILES_TO_METERS) * 10) / 10,
        open_now: (needsHours(item) ? open.get(place.id) : business.is_open_now) ?? null,
        town: (place?.town ?? business.primary_city) || null,
        ordering_enabled: ordering.has(String(item.business_user_id)),
        ...(place ? { location: { id: place.id, name: place.name } } : {}),
        // Where it would be picked up, also of a shop with one place, which is named nowhere.
        place_id: place?.id ?? placeOf.toPickUp(item)[0]?.id ?? null,
      },
    };
  });

  return { items, total: ranked.length, page, page_size: pageSize, has_more: page * pageSize < ranked.length, few,
    ...(few && thing && nearbyShops.namesABusiness(thing) ? { names_business: true } : {}),
    ...(near && (near.unread ? { shops_unread: true } : { shops: near.shops })) };
}

module.exports = {
  DEFAULT_RADIUS_MILES, MAX_RADIUS_MILES, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE,
  viewerExclusions, searchItems,
};
