'use strict';

/**
 * One order to look at (docs/product/autopilot-v2/14-ordering-contract.md, section 4): a thing a shop nearby sells for pickup
 * right now, or on a later day where the words name one ("bread on Saturday"), priced for this person by the checkout's own rules, with a link that
 * opens that checkout filled in. Behind the switch `suggest_orders`, beside `finding_things`.
 *
 * It only reads. Nothing here places an order, holds a card or saves anything; the person does that in the checkout, with
 * their own tap. Money has no say in what comes first: not the shop's fee, not a discount.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { INTENT_TO_TYPE } = require('../../utils/businessConstants');
const { encodePrefill } = require('../../mcp/handoff');
const { isFeatureEnabled } = require('../featureFlagService');
const { groupOf } = require('../businessCatalog/groups');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
const { viewerExclusions } = require('../businessDiscovery/publicItemSearch');
const storefrontItems = require('../storefrontItems');
const { money, readByIds } = require('../businessMoney/shared');
const { loadBusinessHours, locationZone, openWindows } = require('../scheduling/businessHours');
const { dayAndTime, dayWords, daysFrom, fullClock, inZone } = require('../ai/plainTimes');
const { askedTime, windowOf } = require('../businessDiscovery/askedTime');
const { orderBefore, readyAt } = require('../businessDiscovery/readyBy');
const carSide = require('../businessCommerce/carSide');
const batches = require('../businessCommerce/batch');
const settingsOf = require('../businessCommerce/settings');
const placeWords = require('../businessCommerce/placeWords');
const pickupSlots = require('../businessCommerce/pickupSlots');
const { placeName } = require('../businessCommerce/soldAt');
const { inStock, oldCount, looksFirst } = require('../businessCommerce/storefront');
const { optionsNow } = require('../businessCommerce/stockSplit');
const { askedWords, mentionsAll, choicesSaid, shopNamed } = require('./asked');
const { avoiding } = require('./avoid');
const { openStretch, groupAt, clockOf, GROUPS_M } = require('./places');
const { gridBox, metersBetween, whereWords } = require('./where');
const { HOUR_MS, MINUTE_MS, earliest, shuffle } = require('./words');

const SWITCH = 'suggest_orders';
const WAY_IN = 'assistant';
// Each shop's places, the nearest first; so many shops at a time, until something fits; and what is read of one menu.
const MOST_PLACES = 3;
const AT_ONCE = 8;
const MOST_ITEMS = 100;
// Priced so many at a time, until one fits. Another round needs this long.
const PRICED = 3;
const ROUND_MS = 900;
const LOOKED_AT_MS = 10 * MINUTE_MS;
const HOLDS_MS = 15 * MINUTE_MS;
const SPARE_MS = 10 * MINUTE_MS;
// Wanted this much later than it would be ready, a pickup time close to theirs is better, where the shop offers them.
const MUCH_LATER_MS = 45 * MINUTE_MS;
// How far ahead a closed shop's next opening is told.
const OPENS_WITHIN_MS = 7 * 24 * HOUR_MS;
// Open until 2 AM is still tonight.
const NIGHT_ENDS = 5;
const KINDS = ['menu_item', 'product'];
const DAY_BEFORE_SHOP = /\b((?:(?:on|for|this) ){0,2}(?:today|tonight|tomorrow|weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?: (?:morning|afternoon|evening|night))?) ((?:at|from) (?!noon|midnight|\d).+)$/i;
const FOOD_GROUPS = new Set(['food_drink', 'coffee']);
const FOOD_LOOK = new Set([...FOOD_GROUPS, 'groceries']);
// A shop that doesn't say what it is may sell food too: the line about allergies goes with it.
const MAYBE_FOOD = new Set([...FOOD_LOOK, 'other']);
// Refusals that are the shop's or the person's: nothing else there would do better.
const WHOLE_SHOP = /^(STORE_|UNPUBLISHED|OWN_BUSINESS|BLOCKED)/;
const ITEM_COLUMNS = 'id, business_user_id, name, description, kind, price_cents, price_max_cents, tags, modifiers, fulfillment_modes, prep_minutes, '
  + 'available_at_location_ids, sort_order, in_stock, track_inventory, stock_quantity, external_provider, last_synced_at, updated_at, details, section:category_id(name)';
// Places of a shop nobody comes to, and those that are somebody's home.
const NOT_OFFERED = new Set([INTENT_TO_TYPE.HOME_BASED_PRIVATE, INTENT_TO_TYPE.SERVICE_AREA_ONLY, INTENT_TO_TYPE.MAILING_ONLY]);

/** Is suggesting an order on for this person? For someone signed out only when it is on for everyone: they are asked to sign in. */
const ordersOn = (user) => isFeatureEnabled(SWITCH, user && user.role === undefined ? String(user.id) : user ? { id: user.id, role: user.role } : null).catch(() => false);

// ─── The shops ─────────────────────────────────────────────────────────────

/**
 * The places a shop hands orders over at: those with an address it shows and that are nobody's home, else its main one. One whose
 * address isn't shown is only for a shop that wrote how to pick up there: otherwise nobody would learn where to go, not even
 * once the order was accepted.
 */
function placesOf(locations, profile, settings) {
  const shown = locations.map((row) => ({ row, open: toPublicBusinessLocation(row) }));
  const offered = shown.filter(({ row, open }) => open.address && !NOT_OFFERED.has(row.location_type));
  const main = shown.find(({ row }) => row.id === profile.primary_location_id) || shown.find(({ row }) => row.is_primary) || shown[0];
  const places = offered.length ? offered : main ? [main] : [];
  return places.filter(({ row, open }) => open.location && (open.address || placeWords.at(settings, row.id).pickup_instructions)).map(({ row, open }) => ({
    id: row.id, main: row.is_primary === true, name: placeName(open), address: [open.address, open.city].filter(Boolean).join(', '), hidden: !open.address,
    timezone: locationZone(row), latitude: open.location.latitude, longitude: open.location.longitude, several: offered.length > 1,
  }));
}

/**
 * The shops around that take orders: published, ordering on, not paused, not blocked either way and not the person's own, the
 * nearest first. Whether one is open is looked up only for those that have something fitting (`openPlaces`).
 */
async function shopsTakingOrders({ user, where, now }) {
  const furthest = GROUPS_M[GROUPS_M.length - 1];
  const box = gridBox(where.point, furthest);
  const [{ data, error }, leaveOut] = await Promise.all([
    supabaseAdmin.rpc('find_businesses_in_bounds', { p_south: box.south, p_west: box.west, p_north: box.north, p_east: box.east, p_limit: 1000 }),
    viewerExclusions(user.id),
  ]);
  if (error) throw new Error(`Businesses read failed: ${error.message}`);
  const around = new Map((data || []).filter((row) => row.username && row.business_type !== 'pop_up_temporary' && !leaveOut.has(String(row.business_user_id)))
    .map((row) => [row.business_user_id, row]));
  const profiles = await readByIds([...around.keys()], (ids) => supabaseAdmin.from('BusinessProfile')
    .select('business_user_id, primary_location_id, commerce_settings').in('business_user_id', ids).eq('is_published', true).eq('commerce_settings->>ordering_enabled', 'true'));
  const taking = profiles.map((profile) => ({ profile, row: around.get(profile.business_user_id), settings: settingsOf.resolve(profile.commerce_settings) }))
    .filter(({ settings }) => settings.ordering_enabled && !settingsOf.pausedUntil(settings, now.toMillis()));
  if (!taking.length) return [];
  const locations = await readByIds(taking.map(({ profile }) => profile.business_user_id), (ids) => supabaseAdmin.from('BusinessLocation')
    .select(`business_user_id, ${PUBLIC_LOCATION_COLUMNS}`).in('business_user_id', ids).eq('is_active', true).limit(1000), 50);
  return taking.map(({ profile, row, settings }) => {
    const group = groupOf(row.categories);
    const places = placesOf(locations.filter((one) => one.business_user_id === profile.business_user_id), profile, settings)
      .map((place) => ({ ...place, distance_m: metersBetween(where.point, place) }))
      .filter((place) => place.distance_m <= furthest).sort((a, b) => a.distance_m - b.distance_m).slice(0, MOST_PLACES);
    return { id: profile.business_user_id, name: row.name || row.username, username: row.username, settings, food: FOOD_GROUPS.has(group), looksFood: FOOD_LOOK.has(group), mayBeFood: MAYBE_FOOD.has(group), near: places };
  }).filter((shop) => shop.near.length).sort((a, b) => a.near[0].distance_m - b.near[0].distance_m);
}

/**
 * The shop with its places that are open now, by the hours it keeps here; none on a holiday it set no hours for. `closed`: the ones
 * that surely aren't, with when they open next.
 */
async function openPlaces(shop, now) {
  const places = await Promise.all(shop.near.map(async (place) => {
    const hours = await loadBusinessHours(shop.id, place.id);
    if (!hours || hours.location_id !== place.id) return null;
    const stretch = openStretch(hours, now);
    if (stretch) return { ...place, until: stretch.until };
    const ms = now.toMillis();
    const starts = openWindows(hours, ms, ms + OPENS_WITHIN_MS).map(({ start }) => start).sort((a, b) => a - b);
    // Open by its usual hours, on a holiday it says nothing about: nobody can tell.
    return starts.length && starts[0] > ms ? { ...place, opens: inZone(starts[0], now.zoneName) } : null;
  }));
  return { ...shop, places: places.filter((place) => place && !place.opens), closed: places.filter((place) => place?.opens) };
}

// ─── What they sell ────────────────────────────────────────────────────────

/** Things that can be ordered from these shops, as the shops keep them: the ones in stock, or with `soldOut` the others too. */
function sellable(columns, { soldOut = false } = {}) {
  const query = supabaseAdmin.from('BusinessCatalogItem').select(columns)
    .eq('status', 'active').eq('is_orderable', true).in('kind', KINDS).gt('price_cents', 0);
  return soldOut ? query : query.not('in_stock', 'is', false).or('track_inventory.not.is.true,stock_quantity.is.null,stock_quantity.gt.0');
}

/** Something to eat for sure: what a request without words may get. */
const isFood = (item, shop) => item.kind === 'menu_item' || shop.food;
/** Something that may be food, also from a grocery or a shop that doesn't say what it is: the line about allergies goes with it. */
const mayBeFood = (item, shop) => isFood(item, shop) || shop.mayBeFood;

/** A size of which none is left is sold out, whoever reads its choices from here on. */
const asNow = (item) => ({ ...item, modifiers: optionsNow(item) });
const priceIsOne = (item) => (item.price_max_cents == null || item.price_max_cents === item.price_cents)
  && (!item.fulfillment_modes?.length || item.fulfillment_modes.includes('pickup'));

/** What a shop says of a thing beside its name: the part of the menu it is in, its description, its tags and its choices. */
const textsOf = (item) => [item.section?.name, item.description, ...(item.tags || []),
  ...(Array.isArray(item.modifiers) ? item.modifiers : []).flatMap((group) => [group.name, ...(group.options || []).map((one) => one.name)])];

/**
 * What was asked for in words, at these shops: { items, gone, words }. `gone`: what is called so and sold out. Then nothing that only
 * mentions the words is offered in its place: whoever wants eggs isn't helped by a box with eggs in it.
 */
async function matching(shops, words) {
  const ids = shops.map((shop) => shop.id);
  const read = async (text, soldOut) => {
    const found = (await storefrontItems.matchItems(ids, text, { kinds: KINDS, orderableOnly: true, inStockOnly: !soldOut })).map((item) => item.id);
    return (found.length ? await readByIds(found, (some) => sellable(ITEM_COLUMNS, { soldOut }).in('id', some)) : []).filter(priceIsOne).map(asNow);
  };
  const called = (item) => storefrontItems.textRank(item, words) === 3;
  // "32 oz jam" where just that size is sold out: it's gone, for them.
  const has = (item) => inStock(item) && ![...choicesSaid(item, words).values()].some((option) => option.sold_out === true);
  const items = (await read(words, false)).filter((item) => has(item) || batches.isOver(item));
  if (items.some(called)) return { items, gone: [], words };
  // Of a batch that is over, that is said (whyNothing), not that it ran out.
  const gone = (await read(words, true)).filter((item) => !has(item) && !batches.isOver(item));
  if (gone.some(called)) return { items: [], gone: gone.filter(called), words };
  const asked = askedWords(words);
  if (items.length || gone.length || asked.length < 2) return { items, gone, words };
  // A size or another choice isn't in the catalog's index: with any of the words, those that have all of them somewhere.
  const { mostCents } = storefrontItems.priceLimit(words);
  const all = (await read(asked.join(' or '), true)).filter((item) => (mostCents === null || item.price_cents <= mostCents) && mentionsAll([item.name, ...textsOf(item)], words));
  return { items: all.filter((item) => has(item) || batches.isOver(item)), gone: all.filter((item) => !has(item) && !batches.isOver(item)), words };
}

/**
 * Where to look, and for what: as `matching`, with `at`, the shops that were named, or null. A shop said for sure is looked at first; where a
 * shop's name may be part of a thing's, a thing called just that goes first. `words` null: whatever the named shop sells.
 */
async function sought(shops, said) {
  const named = shopNamed(shops, said);
  const some = (found) => found && (found.items.length || found.gone.length);
  const there = named?.rest ? async () => ({ ...await matching(named.shops, named.rest), at: named.shops }) : null;
  const first = named?.sure && there ? await there() : null;
  if (some(first)) return first;
  const all = { ...await matching(shops, said), at: null };
  if (!named) return all;
  if (some(all) && (named.sure || !there || all.items.some((item) => storefrontItems.textRank(item, said) === 3))) return all;
  if (!there) return { items: null, gone: [], words: null, at: named.shops };
  const second = first || await there();
  return some(second) || !some(all) ? second : all;
}

/** What one shop sells, in its own order: `part` is what is surely to eat (`isFood`), the `rest`, or `all`. */
async function menuOf(shop, part) {
  if (shop.food && part === 'rest') return [];
  const query = sellable(ITEM_COLUMNS).eq('business_user_id', shop.id);
  const some = shop.food || part === 'all' ? query : part === 'rest' ? query.neq('kind', 'menu_item') : query.eq('kind', 'menu_item');
  const { data, error } = await some.order('sort_order').order('id').limit(MOST_ITEMS);
  if (error) throw new Error(`Things to order read failed: ${error.message}`);
  return (data || []).filter(priceIsOne).map(asNow);
}

/**
 * The shops with what they have for this ask, a few shops at a time: with words the best match first, else the nearest. A closed one comes too
 * when something was asked for, so that it can be said. `anything`: without words, what isn't to eat comes too, after all that is. `next()` answers
 * [{ item, shop }], or null after the last. Running out of time is an error: "nothing" would not be true. `later`: for another day, whether a shop is open now
 * says nothing.
 */
async function offersOf(shops, said, now, until, { anything = false, later = false } = {}) {
  const { items, gone, words, at } = said ? await sought(shops, said) : { items: null, gone: [], words: null, at: null };
  const menus = items && new Map();
  for (const item of items || []) menus.set(item.business_user_id, [...(menus.get(item.business_user_id) || []), item]);
  const best = (shop) => Math.max(...menus.get(shop.id).map((item) => storefrontItems.textRank(item, words)));
  const each = (some, part) => some.map((shop) => ({ shop, part }));
  let waiting = menus ? each(shops.filter((shop) => menus.has(shop.id)).sort((a, b) => best(b) - best(a)))
    : at ? each(at, 'all') : [...each(shops, 'food'), ...(anything ? each(shops, 'rest') : [])];
  // A shop's hours are read once, also when it is looked at for both parts.
  const looked = new Map();
  const placesOpen = (shop) => { if (!looked.has(shop.id)) looked.set(shop.id, later ? { ...shop, places: shop.near, closed: [] } : openPlaces(shop, now)); return looked.get(shop.id); };
  return {
    words, at, gone: gone.map((item) => ({ item, shop: shops.find((shop) => shop.id === item.business_user_id) })),
    left: () => waiting.length > 0,
    async next() {
      if (!waiting.length) return null;
      if (Date.now() > until) throw new Error('Out of time');
      // What is to eat and what isn't never come together: the first goes first.
      const batch = waiting.slice(0, AT_ONCE).filter(({ part }) => part === waiting[0].part);
      waiting = waiting.slice(batch.length);
      const open = (await Promise.all(batch.map(async ({ shop, part }) => ({ part, shop: await placesOpen(shop) }))))
        .filter(({ shop }) => shop.places.length || (said && shop.closed.length));
      return (await Promise.all(open.map(async ({ shop, part }) => (menus ? menus.get(shop.id) : await menuOf(shop, part)).map((item) => ({ item, shop }))))).flat();
    },
  };
}

/**
 * The way through the choices of a thing: the ones that were said, else the cheapest where one is needed. { ids, cents, asks, called }. `asks`: there is
 * really something left to choose. `called`: the thing with what was said of it, "Raspberry jam, 32 oz".
 */
function choiceFor(item, words) {
  const said = words ? choicesSaid(item, words) : new Map();
  const groups = (Array.isArray(item.modifiers) ? item.modifiers : []).map((group) => ({ ...group, was: group.options?.length, options: (group.options || []).filter((option) => option.sold_out !== true) }))
    .filter((group) => group.options.length && (group.required || said.has(group.id)));
  const delta = (option) => (Number.isSafeInteger(option.price_delta_cents) ? option.price_delta_cents : 0);
  const taken = groups.map((group) => ({ group, option: said.get(group.id) || [...group.options].sort((a, b) => delta(a) - delta(b))[0] }));
  const asks = groups.some((group) => group.options.length > 1 && !said.has(group.id));
  return {
    ids: taken.map(({ group, option }) => `${group.id}:${option.id}`), cents: taken.reduce((sum, { option }) => sum + delta(option), 0), asks,
    // The link that opens a thing for its choices carries none of them. The only size left is named too.
    called: asks ? item.name : [item.name, ...taken.filter(({ group }) => said.has(group.id) || group.was > group.options.length).map(({ option }) => option.name)].join(', '),
  };
}

// ─── Which one, and when it is ready ───────────────────────────────────────

/** Of the shop's places that sell it, the nearest where it can still be made and picked up before closing; else { why } not. */
function placeFor({ item, shop, choice }, { now, by }) {
  const listed = Array.isArray(item.available_at_location_ids) ? item.available_at_location_ids : [];
  const prep = item.prep_minutes || shop.settings.default_prep_minutes;
  const ready = now.plus({ minutes: prep + (shop.settings.auto_accept_prepaid && shop.settings.prepaid_enabled && !looksFirst(item) ? 0 : shop.settings.accept_timeout_minutes) });
  const sells = (one) => !listed.length || listed.includes(one.id);
  const open = shop.places.filter(sells);
  if (!open.length) {
    const [next] = shop.closed.filter(sells).sort((a, b) => a.opens - b.opens);
    return { why: next ? 'closed' : null, opens: next?.opens };
  }
  if (by && ready.toMillis() + SPARE_MS > by.toMillis()) return { why: 'late' };
  const place = open.find((one) => !one.until || one.until >= ready);
  // A link that opens one dish for its choices carries no pickup time, so a dish that needs one is for now.
  const later = Boolean(by) && shop.settings.scheduled_pickup_enabled && !choice.asks && by.toMillis() - ready.toMillis() > MUCH_LATER_MS;
  return place ? { place, prep, later } : { why: 'closing' };
}

/** The same rules once it is known how it is paid: a shop accepts only card orders by itself, and none whose count is old (stockCheck.js). */
function stillInTime({ item, shop, place, slot }, { mode, prep }, { now, by }) {
  const byItself = mode === 'prepaid' && shop.settings.auto_accept_prepaid && !looksFirst(item);
  const ready = now.plus({ minutes: prep + (byItself ? 0 : shop.settings.accept_timeout_minutes) });
  return Boolean(slot) || ((!by || ready.toMillis() + SPARE_MS <= by.toMillis()) && (!place.until || place.until >= ready));
}

/**
 * In order: how well it fits the words, what may have run out last, how far it is, then the shop's own order of its menu, which starts somewhere else each
 * day, so that shops and dishes take turns.
 */
function inOrder(found, words, now) {
  const day = now.toISODate();
  const perShop = new Map();
  for (const one of found) perShop.set(one.shop.id, [...(perShop.get(one.shop.id) || []), one]);
  for (const [shopId, menu] of perShop) {
    menu.sort((a, b) => (a.item.sort_order || 0) - (b.item.sort_order || 0) || a.item.id.localeCompare(b.item.id));
    const first = parseInt(shuffle(day, shopId).slice(0, 8), 16) % menu.length;
    menu.forEach((one, i) => { one.turn = (i - first + menu.length) % menu.length; });
  }
  const rank = (one) => (words ? storefrontItems.textRank(one.item, words) : 0);
  return found.sort((a, b) => rank(b) - rank(a) || Number(oldCount(a.item)) - Number(oldCount(b.item)) || groupAt(a.place.distance_m) - groupAt(b.place.distance_m) || a.turn - b.turn
    || shuffle(day, a.shop.id).localeCompare(shuffle(day, b.shop.id)));
}

/**
 * For another day: of the shop's places that sell it, the nearest with a pickup time then, and until when that time can be ordered; else { why }.
 * The time is the first of that day, or of the last day before the one it is wanted by. `once`: reads the times of everything that takes as long there once.
 */
async function placeThen({ item, shop }, { now, wanted, once }) {
  const listed = Array.isArray(item.available_at_location_ids) ? item.available_at_location_ids : [];
  const prep = item.prep_minutes || shop.settings.default_prep_minutes;
  for (const place of shop.near.filter((one) => !listed.length || listed.includes(one.id))) {
    // eslint-disable-next-line no-await-in-loop -- the next place only when this one has no time then
    const then = await once(`${place.id}:${prep}:${batches.batchOf(item) ? item.id : ''}`, () => readyAt({ item, settings: shop.settings, place, from: wanted.from, by: wanted.by, now, timed: true }));
    if (then) return { place, prep, slot: then.slot, orderBy: orderBefore([then.slot], now) };
  }
  // A batch has its own day, which is said.
  return { why: batches.batchOf(item) ? 'batch' : 'day' };
}

/** The latest pickup time the shop offers today that ends before `by`, or null. */
async function slotBefore({ shop, place, prep }, { now, by }) {
  const { settings } = shop;
  // One that the checkout still takes when the card has been looked at for a while.
  const from = now.toMillis() + LOOKED_AT_MS + Math.max(settings.min_schedule_lead_minutes, settings.accept_timeout_minutes + prep) * MINUTE_MS;
  const { days } = await pickupSlots.list({ businessUserId: shop.id, settings, location: { id: place.id, timezone: place.timezone }, days: 1, prepMinutes: prep, nowMs: now.toMillis() });
  return days.flatMap((day) => day.slots).filter((slot) => slot.available && Date.parse(slot.start_at) >= from && Date.parse(slot.end_at) <= by.toMillis()).pop() || null;
}

/** Whose refusal it is. A shop with no way to pay that this person can use is out as a whole; a thing over its limit is only that. */
function refusalOf({ warnings, payment_modes_available: ways }) {
  if (warnings.some(({ code }) => WHOLE_SHOP.test(code))) return 'shop';
  if (!warnings.some(({ code }) => code === 'BUSINESS_CANNOT_RECEIVE')) return 'thing';
  const why = ways.pay_at_pickup_ineligible_reason;
  if (why === 'unavailable') throw new Error('Paying at pickup could not be checked');
  return why === 'over_cap' ? 'thing' : 'shop';
}

/**
 * Priced by the checkout itself, for this person: { mode, answer, slot }. Refused, { refused: 'shop' } when nothing at that shop
 * would do better, else { refused: 'thing' }.
 */
async function priced(one, { user, now, by, mostCents }) {
  const { item, shop, place, choice } = one;
  const slot = one.slot || (one.later ? await slotBefore(one, { now, by }) : null);
  const preview = async (mode) => {
    try {
      return await require('../businessCommerce/orders').preview(shop.id, {
        payment_mode: mode, location_id: place.id, way_in: WAY_IN, items: [{ catalog_item_id: item.id, quantity: 1, modifier_option_ids: choice.ids }],
        ...(slot ? { scheduled_for_at: slot.start_at, pickup_window_end_at: slot.end_at } : {}),
      }, { id: user.id });
    } catch (err) {
      if (err.statusCode && err.statusCode < 500) return { valid: false, warnings: [], payment_modes_available: {} };
      throw err;
    }
  };
  let mode = 'prepaid';
  let answer = await preview(mode);
  if (!answer.payment_modes_available.prepaid && answer.payment_modes_available.pay_at_pickup && answer.payment_modes_available.pay_at_pickup_eligible) {
    mode = 'pay_at_pickup';
    answer = await preview(mode);
  }
  if (!answer.valid) return { refused: refusalOf(answer) };
  if (mostCents && answer.total_cents > mostCents) return { refused: 'thing', why: 'over', cents: answer.total_cents };
  if (!stillInTime({ item, shop, place, slot }, { mode, prep: answer.estimated_prep_minutes }, { now, by })) return { refused: 'thing' };
  // Until when the shop answers an order for a later time today is the checkout's own rule too.
  const held = slot && await pickupSlots.check({
    businessUserId: shop.id, settings: shop.settings, location: { id: place.id, timezone: place.timezone }, prepMinutes: answer.estimated_prep_minutes,
    want: { startMs: Date.parse(slot.start_at), endMs: Date.parse(slot.end_at) }, nowMs: now.toMillis(), window: batches.sharedWindow([item], now.toMillis()),
  });
  return slot && !held.slot ? { refused: 'thing' } : { ...one, mode, answer, slot, answerBy: held?.slot.accept_deadline_at || null };
}

// ─── The words ─────────────────────────────────────────────────────────────

const orderOf = (username) => `/b/${encodeURIComponent(username)}?order=1`;
/** A shop's order page, with nothing chosen yet. */
const pageOf = (username, placeId) => `${orderOf(username)}&location=${placeId}&source=${WAY_IN}`;

function ideaOf({ item, shop, place, choice, mode, answer, slot, orderBy, answerBy }, { where, now, by, avoided }) {
  const card = mode === 'prepaid';
  const { settings } = shop;
  const food = mayBeFood(item, shop);
  const total = choice.asks ? `From ${answer.total_text}` : answer.total_text;
  const withTax = answer.tax_cents > 0 ? ' with tax' : '';
  const slotTimes = slot && [slot.start_at, slot.end_at].map((at) => inZone(at, now.zoneName));
  const onDay = slot && daysFrom(slotTimes[0], now) > 0 ? `${dayWords(slotTimes[0], now)}, ` : '';
  const ready = slot ? `Pickup ${onDay}${sameHalf(...slotTimes)}` : `About ${answer.estimated_prep_minutes} minutes once they accept`;
  // The last moment for it, and the way to get it where there is another than going in.
  const closes = !slot && place.until ? `Open until ${daysFrom(place.until, now) > 0 && place.until.hour >= NIGHT_ENDS ? dayAndTime(place.until, now) : fullClock(place.until)}.` : null;
  // Apps from before pickup at the car (3.0.0) have no such choice in their bag.
  const toCar = carSide.whereToPark(settings, place.id) ? 'They can also bring it to your car if your bag shows that choice.' : null;
  // A link that opens a thing for its choices carries no pickup time.
  const chooseTime = onDay && choice.asks ? 'Choose that time in the bag.' : null;
  const atOnce = card && settings.auto_accept_prepaid && !looksFirst(item);
  // An order for a later time may give the shop longer: past midnight it is the next day's.
  const deadline = slot && inZone(answerBy, now.zoneName);
  const minutes = slot ? Math.round((deadline.toMillis() - now.toMillis()) / MINUTE_MS) : settings.accept_timeout_minutes;
  const answers = minutes > 60 ? `They have until ${daysFrom(deadline, now) === 0 ? fullClock(deadline) : dayAndTime(deadline, now)} to answer.` : `They have ${minutes} minutes to answer.`;
  // The shop's own page says the same of a count nobody touched for a while.
  const unsure = oldCount(item) ? ` ${shop.name} counted this a while ago, so it may have run out since.` : '';
  // Until when the checkout still takes that pickup time.
  const slotGoes = orderBy ? inZone(orderBy.order_by, now.zoneName)
    : slot && slotTimes[0].minus({ minutes: Math.max(settings.min_schedule_lead_minutes, settings.accept_timeout_minutes + answer.estimated_prep_minutes) });
  const at = `location=${place.id}`;
  const page = orderOf(shop.username);
  const pickup = slot ? `&pickup_at=${encodeURIComponent(slot.start_at)}` : '';
  const prefill = choice.asks ? null : encodePrefill([{ itemId: item.id, quantity: 1, optionIds: answer.items[0].selected_modifiers.map((option) => option.option_id) }]);
  const action = choice.asks
    ? { kind: 'choose', label: `Choose · from ${answer.total_text}`, style: 'filled', link: `${page}&item=${item.id}&${at}&source=${WAY_IN}` }
    : { kind: 'checkout', label: `Check out · ${answer.total_text}`, style: 'filled', link: `${page}&bag=1&prefill=${prefill}&${at}${pickup}&seen=${answer.total_cents}&source=${WAY_IN}` };
  return {
    id: `order:${item.id}`, kind: 'order', look: item.kind === 'menu_item' || shop.looksFood ? 'food' : 'shop', title: choice.called, line: `${shop.name}${whereWords(place, where)}`,
    facts: [`${total}${withTax}`, ready], source: { line: `Price and hours from ${shop.name}`, credit: null, url: null },
    starts_at: slot ? new Date(slot.start_at).toISOString() : null, hide_after: earliest(now.plus({ milliseconds: HOLDS_MS }), place.until, slotGoes), link: action.link,
    order: {
      business: { id: shop.id, name: shop.name, username: shop.username },
      location: { id: place.id, name: place.several ? place.name : shop.name, address: place.several && !place.hidden ? place.address : null },
      items: [{ name: choice.called, quantity: 1 }],
      total_cents: answer.total_cents, total_text: total,
      // Small, under everything else: the price itself is on the button.
      total_note: [withTax && 'With tax.', card && `You can add a tip ${choice.asks ? 'before you pay' : 'on the next page'}.`].filter(Boolean).join(' ') || null,
      ready_line: ready,
      by_line: [orderBy && `${orderBy.order_by_text} for that time.`, closes, chooseTime, toCar, by && "We can't tell how long the way takes."].filter(Boolean).join(' ') || null,
      // One line about paying. What can be canceled, and when, is on the checkout.
      answer_line: `${atOnce ? `You're charged when you order. ${shop.name} accepts card orders right away.` : `${card ? "You're charged only if they say yes." : 'You pay at pickup.'} ${answers}`}${unsure}`,
      // Apps from before read these two as lines of their own.
      pay_line: null, cancel_line: null,
      // Also where somebody named something they avoid, whatever the shop calls itself. It says what was done, never that it is safe.
      care_line: avoided ? `We left out dishes whose menu mentions ${avoided.named}. We can't check ingredients. Ask ${shop.name}.`
        : food ? `We can't check ingredients. Ask ${shop.name} about allergies.` : null,
      nothing_line: 'If you do nothing, nothing is ordered.',
    },
    actions: [action],
  };
}

/** "12:15 to 12:30 PM", or "11:45 AM to 12:00 PM". */
const sameHalf = (from, to) => `${from.toFormat('a') === to.toFormat('a') ? from.toFormat('h:mm') : clockOf(from)} to ${to.toFormat('h:mm a')}`;

// ─── Why there is nothing ──────────────────────────────────────────────────

const opensAt = (at, now) => `${['', 'tomorrow '][daysFrom(at, now)] ?? `on ${at.toFormat('cccc')} `}at ${fullClock(at)}`;

/**
 * Why nothing can be ordered of what was asked for: { title, line }, or null when all there is to say is that no shop around has it. What could be
 * had with a little change comes first: another time or price, then what is sold out, then what was left out.
 * @param {{ why: string, item: object, shop: object, choice?: object, opens?: object, cents?: number }[]} found  in the order of the offers
 */
function whyNothing(found, { gone, at, words }, { by, now, most, avoided, wanted }) {
  const first = (why) => found.find((one) => one.why === why);
  // Only the shop was named: nothing is said of one of its things.
  if (!words) {
    if (wanted) return { title: `Nothing to pick up at ${at[0].name} ${wanted.words}`, line: 'Try another day, or leave out the name of the shop.' };
    const shut = first('closed');
    return shut ? { title: `${shut.shop.name} is closed right now`, line: `It opens ${opensAt(shut.opens, now)}.` }
      : { title: `Nothing at ${at[0].name} fits that right now`, line: 'Ask for something else, or leave out the name of the shop.' };
  }
  const over = found.filter((one) => one.why === 'over').sort((a, b) => a.cents - b.cents)[0];
  if (over) {
    const { choice, shop, cents } = over;
    return { title: `That costs more than ${money(most)}`, line: `${choice.called}, ${choice.asks ? 'from ' : ''}${money(cents)}${shop.settings.tax_rate_bps ? ' with tax' : ''} at ${shop.name}.` };
  }
  const day = first('day');
  if (day) return { title: `No pickup time for ${day.choice.called} ${wanted.words}`, line: day.shop.settings.scheduled_pickup_enabled ? `${day.shop.name} sells it, and has no pickup time then. Try another day.`
    : `${day.shop.name} sells it, and only takes orders to pick up right away. Order it on the day you go.` };
  const batch = first('batch');
  if (batch) {
    const said = batches.publicView(batch.item, now.toMillis());
    return { title: `${batch.item.name}: ${said.pickup_line}`, line: `${said.order_line}, on ${batch.shop.name}'s page.` };
  }
  const closed = first('closed');
  if (closed) return { title: `${closed.shop.name} is closed right now`, line: `It sells ${closed.choice.called} and opens ${opensAt(closed.opens, now)}.` };
  const late = first('late');
  if (late) return { title: `${late.choice.called} can't be ready by ${fullClock(by)}`, line: `${late.shop.name} needs more time. Try a later one.` };
  const closing = first('closing');
  if (closing) return { title: `${closing.shop.name} closes too soon for that`, line: `${closing.choice.called} wouldn't be ready before it closes.` };
  if (gone.length) {
    const shops = [...new Set(gone.map(({ shop }) => shop.name))];
    // "Raspberry jam, 32 oz": the size that is gone, where they said one.
    const what = [gone[0].item.name, ...[...choicesSaid(gone[0].item, words).values()].filter((option) => option.sold_out === true).map((option) => option.name)].join(', ');
    if (at) return { title: `Sold out at ${shops[0]}: ${what}`, line: "To look at other shops nearby, ask without this one's name." };
    return { title: `Sold out: ${what}`, line: shops.length > 1 ? 'At every shop near you that sells it on Pantopus.' : `At ${shops[0]}. No other shop near you has it on Pantopus right now.` };
  }
  const ended = first('over_batch');
  if (ended) return { title: batches.overWords(ended.item, now.toMillis()), line: `${ended.shop.name} may offer it again.` };
  if (first('avoid')) return { title: `We left out what mentions ${avoided.named}`, line: 'Nothing else near you fits that right now.' };
  return at ? { title: `We didn't find that at ${at[0].name}`, line: 'It may have another name there. Try other words.' } : null;
}

// ─── The answer ────────────────────────────────────────────────────────────

/** "12:30" today, where they are; null when none was said. */
function timeToday(by, now) {
  if (!by) return null;
  const [hour, minute] = by.split(':').map(Number);
  // "By midnight" or "by 12:30 AM", said in the evening, is tonight's.
  return now.plus({ days: hour < 5 && now.hour >= 12 ? 1 : 0 }).set({ hour, minute, second: 0, millisecond: 0 });
}

/**
 * When the words want it, where that isn't just now: { said, wanted, by }. `said`: the words without it, null where they name no thing ("anything on Saturday").
 * `wanted`: { from, by, words }, for another day or later today; `by`: a time today. `passed`: that time is over.
 */
async function whenWanted(words, shops, now) {
  const none = { said: words, wanted: null, by: null };
  if (!words) return none;
  const read = askedTime(words, { days: true });
  // "Jam for Saturday at Cedar Farm": the day is understood where it is said last.
  const { time, words: thing, anything } = read.time ? read : askedTime(words.replace(DAY_BEFORE_SHOP, '$2 $1'), { days: true });
  if (!time) return none;
  if (time.loose && !anything) {
    // "Taco Tuesday" is what some shop calls a thing.
    const named = await storefrontItems.matchItems(shops.map((shop) => shop.id), words, { kinds: KINDS, orderableOnly: true, literal: true });
    if (named.some((item) => String(item.name || '').toLowerCase().includes(time.day))) return none;
  }
  const window = windowOf(time, now);
  const said = anything ? null : thing;
  if (!window) return { ...none, said, passed: true };
  const today = daysFrom(window.by.minus({ milliseconds: 1 }), now) === 0;
  if (today && !(window.from > now)) return { ...none, said, by: time.on ? null : window.by };
  const day = time.day === 'weekend' ? 'this weekend' : `${time.on ? '' : 'by '}${dayWords(window.from || window.by.minus({ milliseconds: 1 }), now)}`;
  return { ...none, said, anything, wanted: { ...window, words: time.on && !/^(?:to|this)/.test(day) ? `on ${day}` : day } };
}

/**
 * One order that could be placed right now, for now or for the day its words name.
 * @param {{ words?: string|null, by?: string|null, most_cents?: number|null, avoid?: string[]|null }} ask  as the route checked it
 * @param {object[]|null} shops  only at these (`shopsTakingOrders`)
 * @returns {Promise<{ ideas: object[], more: boolean, seen: boolean, late: boolean, meal?: boolean, why: { title: string, line: string, dish: boolean }|null }>}  `more`: others are
 *   left to look at; `seen`: there were some, all shown already; `day`: "on Saturday", where it was looked for another day; `late`: the time they said has passed; `meal`: the first one is
 *   surely to eat; `why`: why there is nothing, where we know, and whether it is about a dish
 */
async function toOrder({ user, where, now, until, shown = [], order: asked, shops = null }) {
  const empty = { ideas: [], more: false, seen: false, late: false, why: null };
  const around = shops || await shopsTakingOrders({ user, where, now });
  const when = await whenWanted(asked.words, around, now);
  const { said, wanted } = when;
  const none = { ...empty, day: wanted?.words || null };
  // A time given beside the words is today's, or that day's.
  const by = wanted ? null : timeToday(asked.by, now) || when.by;
  if (when.passed || (by && by <= now)) return { ...none, late: true };
  if (wanted && asked.by) {
    const [hour, minute] = asked.by.split(':').map(Number);
    const then = (wanted.from || wanted.by.minus({ milliseconds: 1 })).set({ hour, minute, second: 0, millisecond: 0 });
    if (then < wanted.by) Object.assign(wanted, { by: then, words: `${wanted.words} by ${fullClock(then)}` });
  }
  const already = new Set(shown);
  const id = ({ item }) => `order:${item.id}`;
  const avoided = avoiding(asked.avoid);
  // "What can I pick up for under $40?" is about anything. With a time, or something to avoid, it is about a meal.
  const anything = Boolean((asked.most_cents || when.anything) && !by && !avoided);
  const offers = await offersOf(around, said, now, until - ROUND_MS, { anything, later: Boolean(wanted) });
  const times = new Map();
  const once = (key, read) => { if (!times.has(key)) times.set(key, read()); return times.get(key); };
  const missed = [];
  const miss = (one, more) => { missed.push({ ...one, ...more }); return []; };
  /** What of these fits the ask, by what is known before it is priced. */
  const fits = (offer) => {
    const one = { ...offer, choice: choiceFor(offer.item, offers.words) };
    if (avoided?.mentions(one.item.name, textsOf(one.item))) return miss(one, { why: 'avoid' });
    const cents = one.item.price_cents + one.choice.cents;
    const total = cents + Math.round((cents * one.shop.settings.tax_rate_bps) / 10000);
    if (asked.most_cents && total > asked.most_cents) return miss(one, { why: 'over', cents: total });
    // A batch is had in its own window, which this finder of something for now doesn't choose from: its page does.
    if (batches.isOver(one.item)) return miss(one, { why: 'over_batch' });
    if (wanted) return [one];
    if (batches.nowRefusal(batches.sharedWindow([one.item], now.toMillis()), one.item.prep_minutes || one.shop.settings.default_prep_minutes, { nowMs: now.toMillis() })) return miss(one, { why: 'batch' });
    const found = placeFor(one, { now, by });
    // In its window a batch is had now; a later time would be the shop's, not its own.
    if (batches.batchOf(one.item)) found.later = false;
    return found.place ? [{ ...one, ...found }] : miss(one, found);
  };
  let seen = false;
  let unread = null;
  for (let some = await offers.next(); some; some = await offers.next()) { // eslint-disable-line no-await-in-loop -- farther shops only when these have nothing
    let fitting = some.flatMap(fits);
    // eslint-disable-next-line no-await-in-loop -- as above
    if (wanted) fitting = (await Promise.all(fitting.map(async (one) => ({ one, then: await placeThen(one, { now, wanted, once }) })))).flatMap(({ one, then }) => (then.place ? [{ ...one, ...then }] : miss(one, then)));
    seen ||= fitting.some((one) => already.has(id(one)));
    let left = inOrder(fitting, offers.words, now).filter((one) => !already.has(id(one)));
    while (left.length) {
      if (Date.now() > until - ROUND_MS) throw unread || new Error('Out of time');
      const batch = left.slice(0, PRICED);
      // eslint-disable-next-line no-await-in-loop -- the next ones only when none of these can be ordered
      const tried = await Promise.all(batch.map((one) => priced(one, { user, now, by, mostCents: asked.most_cents }).catch((err) => { unread = err; return { refused: 'thing' }; })));
      // A shop that can't take this person's order at all is left out with everything it sells.
      const shut = new Set(batch.filter((_, i) => tried[i].refused === 'shop').map(({ shop }) => shop.id));
      left = left.slice(PRICED).filter(({ shop }) => !shut.has(shop.id));
      tried.forEach((one, i) => { if (one.why) miss(batch[i], one); });
      const good = tried.filter((one) => !one.refused);
      const ideas = good.map((one) => ideaOf(one, { where, now, by, avoided }));
      if (ideas.length) return { ...none, ideas, meal: isFood(good[0].item, good[0].shop), more: left.length > 0 || offers.left() };
    }
  }
  if (unread) throw unread;
  // "By Friday" is also had right now, where no shop has a pickup time to choose.
  if (wanted && !wanted.from && !seen) {
    const soon = await toOrder({ user, where, now, until, shown, order: { ...asked, words: said, by: null }, shops: around });
    if (soon.ideas.length) return soon;
  }
  const why = said ? whyNothing(missed, offers, { by, now, most: asked.most_cents, avoided, wanted }) : null;
  return { ...none, seen, why: why && { ...why, dish: [...missed, ...offers.gone].some(({ item, shop }) => isFood(item, shop)) } };
}

const mainPlaceOf = (shops, id) => shops.filter((shop) => shop.id === id).map((shop) => ({ ...shop, near: shop.near.filter((place) => place.main) })).filter((shop) => shop.near.length);

/**
 * The order page of the first of these shops where this person would really be suggested something, else null. `only`: of that shop alone,
 * and at its main place, the one its card is about (places.js). The ways in from "Something to eat" (contract, 4.4; 11-finding-things-contract.md, 4.3).
 */
async function orderPage(ask, shops, only = null) {
  const found = await shops;
  const [idea] = (await toOrder({ ...ask, shown: [], order: {}, shops: only ? mainPlaceOf(found, only) : found })).ideas;
  return idea ? pageOf(idea.order.business.username, idea.order.location.id) : null;
}

module.exports = { ordersOn, toOrder, orderPage, shopsTakingOrders, SWITCH, WAY_IN };
