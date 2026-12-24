'use strict';

/**
 * One order to look at (docs/product/autopilot-v2/14-ordering-contract.md, section 4): a thing a shop nearby sells for pickup
 * right now, priced for this person by the checkout's own rules, with a link that opens that checkout filled in. Behind the
 * switch `suggest_orders`, beside `finding_things`.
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
const { loadBusinessHours, locationZone } = require('../scheduling/businessHours');
const { dayAndTime, daysFrom, fullClock, inZone } = require('../ai/plainTimes');
const settingsOf = require('../businessCommerce/settings');
const pickupSlots = require('../businessCommerce/pickupSlots');
const { placeName } = require('../businessCommerce/soldAt');
const { openStretch, groupAt, clockOf, GROUPS_M } = require('./places');
const { gridBox, metersBetween, whereWords } = require('./where');
const { MINUTE_MS, earliest, shuffle } = require('./words');

const SWITCH = 'suggest_orders';
const WAY_IN = 'assistant';
// The shops looked at, and each one's places: the nearest first.
const MOST_SHOPS = 25;
const MOST_PLACES = 3;
const MOST_ITEMS = 500;
const PRICED = 3;
const HOLDS_MS = 15 * MINUTE_MS;
const SPARE_MS = 10 * MINUTE_MS;
// Wanted this much later than it would be ready, a pickup time close to theirs is better, where the shop offers them.
const MUCH_LATER_MS = 45 * MINUTE_MS;
const KINDS = ['menu_item', 'product'];
const FOOD_GROUPS = new Set(['food_drink', 'coffee']);
const ITEM_COLUMNS = 'id, business_user_id, name, description, kind, price_cents, price_max_cents, tags, modifiers, fulfillment_modes, prep_minutes, '
  + 'available_at_location_ids, sort_order';
// Places of a shop nobody comes to, and those that are somebody's home.
const NOT_OFFERED = new Set([INTENT_TO_TYPE.HOME_BASED_PRIVATE, INTENT_TO_TYPE.SERVICE_AREA_ONLY, INTENT_TO_TYPE.MAILING_ONLY]);

/** Is suggesting an order on for this person? For someone signed out only when it is on for everyone: they are asked to sign in. */
const ordersOn = (user) => isFeatureEnabled(SWITCH, user && user.role === undefined ? String(user.id) : user ? { id: user.id, role: user.role } : null).catch(() => false);

// ─── The shops ─────────────────────────────────────────────────────────────

/** The places a shop hands orders over at: those with an address it shows and that are nobody's home, else its main one. */
function placesOf(locations, profile) {
  const shown = locations.map((row) => ({ row, open: toPublicBusinessLocation(row) }));
  const offered = shown.filter(({ row, open }) => open.address && !NOT_OFFERED.has(row.location_type));
  const main = shown.find(({ row }) => row.id === profile.primary_location_id) || shown.find(({ row }) => row.is_primary) || shown[0];
  const places = offered.length ? offered : main ? [main] : [];
  return places.filter(({ open }) => open.location).map(({ row, open }) => ({
    id: row.id, name: placeName(open), address: [open.address, open.city].filter(Boolean).join(', '), hidden: !open.address,
    timezone: locationZone(row), latitude: open.location.latitude, longitude: open.location.longitude, several: offered.length > 1,
  }));
}

/**
 * The shops around that take orders right now: published, ordering on, not paused, open by the hours they keep here, not
 * blocked either way and not the person's own. Each with its places that are open, nearest first.
 */
async function shopsTakingOrders({ user, where, now }) {
  const furthest = GROUPS_M[GROUPS_M.length - 1];
  const box = gridBox(where.point, furthest);
  const [{ data, error }, leaveOut] = await Promise.all([
    supabaseAdmin.rpc('find_businesses_in_bounds', { p_south: box.south, p_west: box.west, p_north: box.north, p_east: box.east, p_limit: 1000 }),
    viewerExclusions(user.id),
  ]);
  if (error) throw new Error(`Businesses read failed: ${error.message}`);
  const around = new Map((data || []).filter((row) => row.business_type !== 'pop_up_temporary' && !leaveOut.has(String(row.business_user_id)))
    .map((row) => [row.business_user_id, { ...row, distance_m: metersBetween(where.point, row) }]));
  const profiles = await readByIds([...around.keys()], (ids) => supabaseAdmin.from('BusinessProfile')
    .select('business_user_id, primary_location_id, commerce_settings').in('business_user_id', ids).eq('is_published', true).eq('commerce_settings->>ordering_enabled', 'true'));
  const taking = profiles.map((profile) => ({ profile, row: around.get(profile.business_user_id), settings: settingsOf.resolve(profile.commerce_settings) }))
    .filter(({ settings }) => settings.ordering_enabled && !settingsOf.pausedUntil(settings, now.toMillis()))
    .sort((a, b) => a.row.distance_m - b.row.distance_m).slice(0, MOST_SHOPS);
  if (!taking.length) return [];
  const locations = await readByIds(taking.map(({ profile }) => profile.business_user_id), (ids) => supabaseAdmin.from('BusinessLocation')
    .select(`business_user_id, ${PUBLIC_LOCATION_COLUMNS}`).in('business_user_id', ids).eq('is_active', true).limit(1000));
  const shops = await Promise.all(taking.map(async ({ profile, row, settings }) => {
    const near = placesOf(locations.filter((one) => one.business_user_id === profile.business_user_id), profile)
      .map((place) => ({ ...place, distance_m: metersBetween(where.point, place) }))
      .filter((place) => place.distance_m <= furthest).sort((a, b) => a.distance_m - b.distance_m).slice(0, MOST_PLACES);
    const open = await Promise.all(near.map(async (place) => {
      const hours = await loadBusinessHours(profile.business_user_id, place.id);
      const stretch = hours && hours.location_id === place.id ? openStretch(hours, now) : null;
      return stretch && { ...place, until: stretch.until };
    }));
    const group = groupOf(row.categories);
    return { id: profile.business_user_id, name: row.name || row.username, username: row.username, settings, food: FOOD_GROUPS.has(group), places: open.filter(Boolean) };
  }));
  return shops.filter((shop) => shop.places.length && shop.username);
}

// ─── What they sell ────────────────────────────────────────────────────────

/** Things in stock that can be ordered from these shops, as the shops keep them. */
const sellable = (shopIds, columns) => supabaseAdmin.from('BusinessCatalogItem').select(columns).in('business_user_id', shopIds)
  .eq('status', 'active').eq('is_orderable', true).in('kind', KINDS).gt('price_cents', 0).not('in_stock', 'is', false)
  .or('track_inventory.not.is.true,stock_quantity.is.null,stock_quantity.gt.0');

const isFood = (item, shop) => item.kind === 'menu_item' || shop.food;

async function itemsOf(shops, words) {
  const ids = shops.map((shop) => shop.id);
  const found = words ? (await storefrontItems.matchItems(ids, words, { kinds: KINDS, orderableOnly: true, inStockOnly: true })).map((item) => item.id) : null;
  if (found && !found.length) return [];
  const rows = found ? await readByIds(found.slice(0, MOST_ITEMS), (some) => sellable(ids, ITEM_COLUMNS).in('id', some))
    : await readByIds(ids, (some) => sellable(some, ITEM_COLUMNS).order('sort_order').order('id').limit(MOST_ITEMS));
  const shopOf = new Map(shops.map((shop) => [shop.id, shop]));
  return rows.map((item) => ({ item, shop: shopOf.get(item.business_user_id) })).filter(({ item, shop }) => (words || isFood(item, shop))
    && (item.price_max_cents == null || item.price_max_cents === item.price_cents)
    && (!item.fulfillment_modes?.length || item.fulfillment_modes.includes('pickup')));
}

// What people name when they avoid a family of foods. Naming one leaves out what mentions any of it.
const FAMILIES = [
  ['shellfish', 'shrimp', 'prawn', 'crab', 'lobster', 'clam', 'oyster', 'mussel', 'scallop', 'crawfish', 'calamari', 'squid', 'octopus'],
  ['fish', 'salmon', 'tuna', 'cod', 'halibut', 'trout', 'tilapia', 'anchovy', 'anchovies', 'sardine', 'poke', 'lox'],
  ['nut', 'peanut', 'almond', 'walnut', 'pecan', 'cashew', 'pistachio', 'hazelnut', 'macadamia', 'praline', 'nutella', 'satay', 'marzipan'],
  ['dairy', 'lactose', 'milk', 'cheese', 'cream', 'butter', 'yogurt', 'latte', 'cappuccino', 'mozzarella', 'cheddar', 'parmesan', 'feta', 'ricotta', 'brie', 'custard'],
  ['gluten', 'wheat', 'bread', 'bun', 'bagel', 'toast', 'pasta', 'noodle', 'sandwich', 'burger', 'pizza', 'cake', 'cookie', 'croissant', 'muffin', 'flour', 'ramen', 'udon'],
  ['meat', 'beef', 'pork', 'chicken', 'turkey', 'ham', 'bacon', 'sausage', 'lamb', 'steak', 'burger', 'pepperoni', 'salami', 'prosciutto', 'duck', 'chorizo'],
  ['egg', 'omelet', 'omelette', 'frittata', 'quiche', 'mayo', 'mayonnaise', 'aioli'],
  ['pork', 'ham', 'bacon', 'sausage', 'pepperoni', 'salami', 'prosciutto', 'chorizo', 'carnitas'],
  ['alcohol', 'wine', 'beer', 'cider', 'cocktail', 'whiskey', 'vodka', 'rum', 'tequila'],
];
const plain = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const single = (word) => (word.length > 3 ? word.replace(/ies$/, 'y').replace(/([sxz]|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1') : word);

/** Whether a thing mentions anything the person avoids: in its name, its description, its tags or its choices. */
function mentions(item, avoid) {
  if (!avoid?.length) return false;
  const groups = Array.isArray(item.modifiers) ? item.modifiers : [];
  const said = ` ${plain([item.name, item.description, ...(item.tags || []), ...groups.flatMap((group) => [group.name, ...(group.options || []).map((one) => one.name)])].join(' '))
    .split(' ').map(single).join(' ')} `;
  return avoid.some((typed) => {
    const word = plain(typed).split(' ').map(single).join(' ');
    // "nut" is in "coconut" and "donut", so words are compared whole; a family counts also inside one ("cheeseburger").
    const family = FAMILIES.find((names) => single(names[0]) === word) || [];
    return Boolean(word) && (said.includes(` ${word} `) || family.some((name) => said.includes(name.length > 4 ? single(name) : ` ${single(name)} `)));
  });
}

/** The cheapest way through the choices a thing needs: { ids, asks }. `asks`: there is really something to choose. */
function neededChoice(item) {
  const groups = (Array.isArray(item.modifiers) ? item.modifiers : []).filter((group) => group.required && group.options?.length);
  const delta = (option) => (Number.isSafeInteger(option.price_delta_cents) ? option.price_delta_cents : 0);
  const cheapest = groups.map((group) => ({ group, option: [...group.options].sort((a, b) => delta(a) - delta(b))[0] }));
  return {
    ids: cheapest.map(({ group, option }) => `${group.id}:${option.id}`), cents: cheapest.reduce((sum, { option }) => sum + delta(option), 0),
    asks: groups.some((group) => group.options.length > 1),
  };
}

// ─── Which one, and when it is ready ───────────────────────────────────────

/** Of the shop's places that sell it, the nearest where it can still be made and picked up before closing. */
function placeFor({ item, shop }, { now, by }) {
  const listed = Array.isArray(item.available_at_location_ids) ? item.available_at_location_ids : [];
  const prep = item.prep_minutes || shop.settings.default_prep_minutes;
  const ready = now.plus({ minutes: prep + (shop.settings.auto_accept_prepaid && shop.settings.prepaid_enabled ? 0 : shop.settings.accept_timeout_minutes) });
  if (by && ready.toMillis() + SPARE_MS > by.toMillis()) return null;
  const place = shop.places.find((one) => (!listed.length || listed.includes(one.id)) && (!one.until || one.until >= ready));
  return place ? { place, prep, later: Boolean(by) && shop.settings.scheduled_pickup_enabled && by.toMillis() - ready.toMillis() > MUCH_LATER_MS } : null;
}

/**
 * In order: how well it fits the words, how far it is, then the shop's own order of its menu, which starts somewhere else each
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
  return found.sort((a, b) => rank(b) - rank(a) || groupAt(a.place.distance_m) - groupAt(b.place.distance_m) || a.turn - b.turn
    || shuffle(day, a.shop.id).localeCompare(shuffle(day, b.shop.id)));
}

/** The latest pickup time the shop offers today that ends before `by`, or null. */
async function slotBefore({ shop, place, prep }, { now, by }) {
  const { days } = await pickupSlots.list({ businessUserId: shop.id, settings: shop.settings, location: { id: place.id, timezone: place.timezone }, days: 1, prepMinutes: prep, nowMs: now.toMillis() });
  return days.flatMap((day) => day.slots).filter((slot) => slot.available && Date.parse(slot.end_at) <= by.toMillis()).pop() || null;
}

/** Priced by the checkout itself, for this person: { mode, answer, slot }, or null when the checkout would refuse it. */
async function priced(one, { user, now, by, mostCents }) {
  const { item, shop, place, choice } = one;
  const slot = one.later ? await slotBefore(one, { now, by }) : null;
  const preview = async (mode) => {
    try {
      return await require('../businessCommerce/orders').preview(shop.id, {
        payment_mode: mode, location_id: place.id, way_in: WAY_IN, items: [{ catalog_item_id: item.id, quantity: 1, modifier_option_ids: choice.ids }],
        ...(slot ? { scheduled_for_at: slot.start_at, pickup_window_end_at: slot.end_at } : {}),
      }, { id: user.id });
    } catch (err) {
      if (err.statusCode && err.statusCode < 500) return null;
      throw err;
    }
  };
  let mode = 'prepaid';
  let answer = await preview(mode);
  if (answer && !answer.payment_modes_available.prepaid && answer.payment_modes_available.pay_at_pickup && answer.payment_modes_available.pay_at_pickup_eligible) {
    mode = 'pay_at_pickup';
    answer = await preview(mode);
  }
  if (!answer?.valid || (mostCents && answer.total_cents > mostCents)) return null;
  // Until when the shop answers an order for a later time today is the checkout's own rule too.
  const held = slot && await pickupSlots.check({
    businessUserId: shop.id, settings: shop.settings, location: { id: place.id, timezone: place.timezone }, prepMinutes: answer.estimated_prep_minutes,
    want: { startMs: Date.parse(slot.start_at), endMs: Date.parse(slot.end_at) }, nowMs: now.toMillis(),
  });
  return slot && !held.slot ? null : { ...one, mode, answer, slot, answerBy: held?.slot.accept_deadline_at || null };
}

// ─── The words ─────────────────────────────────────────────────────────────

function ideaOf({ item, shop, place, choice, mode, answer, slot, answerBy }, { where, now, by }) {
  const card = mode === 'prepaid';
  const { settings } = shop;
  const food = isFood(item, shop);
  const total = choice.asks ? `From ${answer.total_text}` : answer.total_text;
  const withTax = answer.tax_cents > 0 ? ' with tax' : '';
  const slotTimes = slot && [slot.start_at, slot.end_at].map((at) => inZone(at, now.zoneName));
  const ready = slot ? `Pickup ${sameHalf(...slotTimes)}` : `About ${answer.estimated_prep_minutes} minutes once they accept`;
  const atOnce = card && settings.auto_accept_prepaid;
  const deadline = slot && inZone(answerBy, now.zoneName);
  const answers = slot ? `They answer by ${daysFrom(deadline, now) === 0 ? fullClock(deadline) : dayAndTime(deadline, now)}.` : `They answer within ${settings.accept_timeout_minutes} minutes.`;
  const at = `location=${place.id}`;
  const page = `/b/${encodeURIComponent(shop.username)}?order=1`;
  const pickup = slot ? `&pickup_at=${encodeURIComponent(slot.start_at)}` : '';
  const prefill = choice.asks ? null : encodePrefill([{ itemId: item.id, quantity: 1, optionIds: choice.ids }]);
  const action = choice.asks
    ? { kind: 'choose', label: 'Choose and check out', style: 'filled', link: `${page}&item=${item.id}&${at}${pickup}&source=${WAY_IN}` }
    : { kind: 'checkout', label: `Check out · ${answer.total_text}`, style: 'filled', link: `${page}&bag=1&prefill=${prefill}&${at}${pickup}&seen=${answer.total_cents}&source=${WAY_IN}` };
  return {
    id: `order:${item.id}`, kind: 'order', look: food ? 'food' : 'shop', title: item.name, line: `${shop.name}${whereWords(place, where)}`,
    facts: [`${total}${withTax}`, ready], source: { line: `Price and hours from ${shop.name}`, credit: null, url: null },
    starts_at: slot ? new Date(slot.start_at).toISOString() : null, hide_after: earliest(now.plus({ milliseconds: HOLDS_MS }), place.until), link: action.link,
    order: {
      business: { id: shop.id, name: shop.name, username: shop.username },
      location: { id: place.id, name: place.several ? place.name : shop.name, address: place.several && !place.hidden ? place.address : null },
      items: [{ name: item.name, quantity: 1 }],
      total_cents: answer.total_cents, total_text: total,
      total_note: [withTax && 'With tax.', card && 'You can add a tip.'].filter(Boolean).join(' ') || null,
      ready_line: ready, by_line: by ? "We can't tell how long the way takes." : null,
      pay_line: card ? null : 'You pay at pickup',
      answer_line: atOnce ? `${shop.name} accepts card orders right away.` : card ? `${answers} You pay only if they say yes.` : answers,
      cancel_line: atOnce ? "You can't cancel after you pay." : 'You can cancel until they accept.',
      care_line: food ? `We can't check ingredients. Ask ${shop.name} about allergies.` : null,
      nothing_line: 'If you do nothing, nothing is ordered.',
    },
    actions: [action],
  };
}

/** "12:15 to 12:30 PM", or "11:45 AM to 12:00 PM". */
const sameHalf = (from, to) => `${from.toFormat('a') === to.toFormat('a') ? from.toFormat('h:mm') : clockOf(from)} to ${to.toFormat('h:mm a')}`;

// ─── The answer ────────────────────────────────────────────────────────────

/** "12:30" today, where they are; null when none was said. */
function timeToday(by, now) {
  if (!by) return null;
  const [hour, minute] = by.split(':').map(Number);
  return now.set({ hour, minute, second: 0, millisecond: 0 });
}

/**
 * One order that could be placed right now.
 * @param {{ words?: string|null, by?: string|null, most_cents?: number|null, avoid?: string[]|null }} ask  as the route checked it
 * @returns {Promise<{ ideas: object[], more: boolean, seen: boolean, late: boolean }>}  `more`: others are left to look at;
 *   `seen`: there were some, all shown already; `late`: the time they said has passed
 */
async function toOrder({ user, where, now, shown = [], order: asked }) {
  const by = timeToday(asked.by, now);
  if (by && by <= now) return { ideas: [], more: false, seen: false, late: true };
  const shops = await shopsTakingOrders({ user, where, now });
  if (!shops.length) return { ideas: [], more: false, seen: false, late: false };
  const already = new Set(shown);
  const fitting = (await itemsOf(shops, asked.words)).flatMap((one) => {
    if (mentions(one.item, asked.avoid)) return [];
    const choice = neededChoice(one.item);
    const cents = one.item.price_cents + choice.cents;
    if (asked.most_cents && cents + Math.round((cents * one.shop.settings.tax_rate_bps) / 10000) > asked.most_cents) return [];
    const found = placeFor(one, { now, by });
    return found ? [{ ...one, ...found, choice }] : [];
  });
  const left = inOrder(fitting, asked.words, now).filter(({ item }) => !already.has(`order:${item.id}`));
  const tried = await Promise.all(left.slice(0, PRICED).map((one) => priced(one, { user, now, by, mostCents: asked.most_cents })));
  const ideas = tried.filter(Boolean).map((one) => ideaOf(one, { where, now, by }));
  return { ideas, more: left.length > PRICED, seen: fitting.length > 0 && !left.length, late: false };
}

/** Whether a shop close by could really be suggested right now: the way in from "Something to eat" (contract, 4.4). */
async function canOrderNear({ user, where, now }) {
  const shops = await shopsTakingOrders({ user, where, now });
  if (!shops.length) return false;
  const food = new Set(shops.filter((shop) => shop.food).map((shop) => shop.id));
  const { data, error } = await sellable(shops.map((shop) => shop.id), 'business_user_id, kind').order('kind').limit(50);
  if (error) throw new Error(`Things to order read failed: ${error.message}`);
  return (data || []).some((item) => item.kind === 'menu_item' || food.has(item.business_user_id));
}

module.exports = { ordersOn, toOrder, canOrderNear, SWITCH, WAY_IN };
