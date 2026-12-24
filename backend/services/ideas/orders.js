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
const { mentionsAny } = require('./avoid');
const { openStretch, groupAt, clockOf, GROUPS_M } = require('./places');
const { gridBox, metersBetween, whereWords } = require('./where');
const { MINUTE_MS, earliest, shuffle } = require('./words');

const SWITCH = 'suggest_orders';
const WAY_IN = 'assistant';
// Each shop's places, the nearest first; so many shops' hours at a time, until enough are open; and what is read of one menu.
const MOST_PLACES = 3;
const AT_ONCE = 8;
const ENOUGH_OPEN = 8;
const MOST_ITEMS = 100;
// Priced so many at a time, until one fits. Another round needs this long.
const PRICED = 3;
const ROUND_MS = 900;
const HOLDS_MS = 15 * MINUTE_MS;
const SPARE_MS = 10 * MINUTE_MS;
// Wanted this much later than it would be ready, a pickup time close to theirs is better, where the shop offers them.
const MUCH_LATER_MS = 45 * MINUTE_MS;
const KINDS = ['menu_item', 'product'];
const FOOD_GROUPS = new Set(['food_drink', 'coffee']);
const MAYBE_FOOD = new Set([...FOOD_GROUPS, 'groceries', 'other']);
// Refusals that are the shop's or the person's: nothing else there would do better.
const WHOLE_SHOP = /^(STORE_|UNPUBLISHED|BUSINESS_CANNOT_RECEIVE|OWN_BUSINESS|BLOCKED|PAY_AT_PICKUP_(?!CAP))/;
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
    const places = placesOf(locations.filter((one) => one.business_user_id === profile.business_user_id), profile)
      .map((place) => ({ ...place, distance_m: metersBetween(where.point, place) }))
      .filter((place) => place.distance_m <= furthest).sort((a, b) => a.distance_m - b.distance_m).slice(0, MOST_PLACES);
    return { id: profile.business_user_id, name: row.name || row.username, username: row.username, settings, food: FOOD_GROUPS.has(group), mayBeFood: MAYBE_FOOD.has(group), near: places };
  }).filter((shop) => shop.near.length).sort((a, b) => a.near[0].distance_m - b.near[0].distance_m);
}

/** The shop with its places that are open now, by the hours it keeps here; none on a holiday it set no hours for. */
async function openPlaces(shop, now) {
  const places = await Promise.all(shop.near.map(async (place) => {
    const hours = await loadBusinessHours(shop.id, place.id);
    const stretch = hours && hours.location_id === place.id ? openStretch(hours, now) : null;
    return stretch && { ...place, until: stretch.until };
  }));
  return { ...shop, places: places.filter(Boolean) };
}

/** Of these shops, in their order, those that are open: a few at a time, until there are enough or the time is up. */
async function openAmong(shops, now, until, enough = ENOUGH_OPEN) {
  const open = [];
  for (let i = 0; i < shops.length && open.length < enough && Date.now() < until; i += AT_ONCE) {
    // eslint-disable-next-line no-await-in-loop -- each batch only if the ones before weren't enough
    open.push(...(await Promise.all(shops.slice(i, i + AT_ONCE).map((shop) => openPlaces(shop, now)))).filter((shop) => shop.places.length));
  }
  return open;
}

// ─── What they sell ────────────────────────────────────────────────────────

/** Things in stock that can be ordered from these shops, as the shops keep them. */
const sellable = (shopIds, columns) => supabaseAdmin.from('BusinessCatalogItem').select(columns).in('business_user_id', shopIds)
  .eq('status', 'active').eq('is_orderable', true).in('kind', KINDS).gt('price_cents', 0).not('in_stock', 'is', false)
  .or('track_inventory.not.is.true,stock_quantity.is.null,stock_quantity.gt.0');

/** Something to eat for sure: what a request without words may get. */
const isFood = (item, shop) => item.kind === 'menu_item' || shop.food;
/** Something that may be food, also from a grocery or a shop that doesn't say what it is: the line about allergies goes with it. */
const mayBeFood = (item, shop) => isFood(item, shop) || shop.mayBeFood;

const priceIsOne = (item) => (item.price_max_cents == null || item.price_max_cents === item.price_cents)
  && (!item.fulfillment_modes?.length || item.fulfillment_modes.includes('pickup'));

/** What was asked for in words, at any of these shops: shop id → items, the shops with the best match first. */
async function matching(shops, words) {
  const ids = shops.map((shop) => shop.id);
  const found = (await storefrontItems.matchItems(ids, words, { kinds: KINDS, orderableOnly: true, inStockOnly: true })).map((item) => item.id);
  const rows = found.length ? await readByIds(found, (some) => sellable(ids, ITEM_COLUMNS).in('id', some)) : [];
  const menus = new Map();
  for (const item of rows.filter(priceIsOne)) menus.set(item.business_user_id, [...(menus.get(item.business_user_id) || []), item]);
  const best = (shop) => Math.max(...menus.get(shop.id).map((item) => storefrontItems.textRank(item, words)));
  return { menus, shops: shops.filter((shop) => menus.has(shop.id)).sort((a, b) => best(b) - best(a)) };
}

/** What one shop sells to eat, in its own order. */
async function menuOf(shop) {
  const query = sellable([shop.id], ITEM_COLUMNS);
  const { data, error } = await (shop.food ? query : query.eq('kind', 'menu_item')).order('sort_order').order('id').limit(MOST_ITEMS);
  if (error) throw new Error(`Things to order read failed: ${error.message}`);
  return (data || []).filter(priceIsOne);
}

/** Open shops with what they have for this ask: [{ item, shop }]. */
async function offers(shops, words, now, until) {
  if (words) {
    const { menus, shops: having } = await matching(shops, words);
    return (await openAmong(having, now, until)).flatMap((shop) => menus.get(shop.id).map((item) => ({ item, shop })));
  }
  const open = await openAmong(shops, now, until);
  return (await Promise.all(open.map(async (shop) => (await menuOf(shop)).map((item) => ({ item, shop }))))).flat();
}

/** Whether a thing mentions anything the person avoids: in its name, its description, its tags or its choices. */
const mentions = (item, avoid) => mentionsAny([item.name, item.description, ...(item.tags || []),
  ...(Array.isArray(item.modifiers) ? item.modifiers : []).flatMap((group) => [group.name, ...(group.options || []).map((one) => one.name)])], avoid);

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
function placeFor({ item, shop, choice }, { now, by }) {
  const listed = Array.isArray(item.available_at_location_ids) ? item.available_at_location_ids : [];
  const prep = item.prep_minutes || shop.settings.default_prep_minutes;
  const ready = now.plus({ minutes: prep + (shop.settings.auto_accept_prepaid && shop.settings.prepaid_enabled ? 0 : shop.settings.accept_timeout_minutes) });
  if (by && ready.toMillis() + SPARE_MS > by.toMillis()) return null;
  const place = shop.places.find((one) => (!listed.length || listed.includes(one.id)) && (!one.until || one.until >= ready));
  // A link that opens one dish for its choices carries no pickup time, so a dish that needs one is for now.
  const later = Boolean(by) && shop.settings.scheduled_pickup_enabled && !choice.asks && by.toMillis() - ready.toMillis() > MUCH_LATER_MS;
  return place ? { place, prep, later } : null;
}

/** The same rules once it is known how it is paid: a shop accepts only card orders by itself. */
function stillInTime({ shop, place, slot }, { mode, prep }, { now, by }) {
  const byItself = mode === 'prepaid' && shop.settings.auto_accept_prepaid;
  const ready = now.plus({ minutes: prep + (byItself ? 0 : shop.settings.accept_timeout_minutes) });
  return Boolean(slot) || ((!by || ready.toMillis() + SPARE_MS <= by.toMillis()) && (!place.until || place.until >= ready));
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

/**
 * Priced by the checkout itself, for this person: { mode, answer, slot }. Refused, { refused: 'shop' } when nothing at that shop
 * would do better, else { refused: 'thing' }.
 */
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
  if (!answer.valid) return { refused: answer.warnings.some(({ code }) => WHOLE_SHOP.test(code)) ? 'shop' : 'thing' };
  if ((mostCents && answer.total_cents > mostCents) || !stillInTime({ shop, place, slot }, { mode, prep: answer.estimated_prep_minutes }, { now, by })) return { refused: 'thing' };
  // Until when the shop answers an order for a later time today is the checkout's own rule too.
  const held = slot && await pickupSlots.check({
    businessUserId: shop.id, settings: shop.settings, location: { id: place.id, timezone: place.timezone }, prepMinutes: answer.estimated_prep_minutes,
    want: { startMs: Date.parse(slot.start_at), endMs: Date.parse(slot.end_at) }, nowMs: now.toMillis(),
  });
  return slot && !held.slot ? { refused: 'thing' } : { ...one, mode, answer, slot, answerBy: held?.slot.accept_deadline_at || null };
}

// ─── The words ─────────────────────────────────────────────────────────────

function ideaOf({ item, shop, place, choice, mode, answer, slot, answerBy }, { where, now, by, avoid }) {
  const card = mode === 'prepaid';
  const { settings } = shop;
  const food = mayBeFood(item, shop);
  const total = choice.asks ? `From ${answer.total_text}` : answer.total_text;
  const withTax = answer.tax_cents > 0 ? ' with tax' : '';
  const slotTimes = slot && [slot.start_at, slot.end_at].map((at) => inZone(at, now.zoneName));
  const ready = slot ? `Pickup ${sameHalf(...slotTimes)}` : `About ${answer.estimated_prep_minutes} minutes once they accept`;
  const atOnce = card && settings.auto_accept_prepaid;
  const deadline = slot && inZone(answerBy, now.zoneName);
  // An order for later today is answered in the shop's own time too, unless preparing must start before that.
  const cutShort = slot && deadline < now.plus({ minutes: settings.accept_timeout_minutes - 1 });
  const answers = cutShort ? `They answer by ${daysFrom(deadline, now) === 0 ? fullClock(deadline) : dayAndTime(deadline, now)}.` : `They answer within ${settings.accept_timeout_minutes} minutes.`;
  // Until when the checkout still takes that pickup time.
  const slotGoes = slot && slotTimes[0].minus({ minutes: Math.max(settings.min_schedule_lead_minutes, settings.accept_timeout_minutes + answer.estimated_prep_minutes) });
  const at = `location=${place.id}`;
  const page = `/b/${encodeURIComponent(shop.username)}?order=1`;
  const pickup = slot ? `&pickup_at=${encodeURIComponent(slot.start_at)}` : '';
  const prefill = choice.asks ? null : encodePrefill([{ itemId: item.id, quantity: 1, optionIds: answer.items[0].selected_modifiers.map((option) => option.option_id) }]);
  const action = choice.asks
    ? { kind: 'choose', label: 'Choose and check out', style: 'filled', link: `${page}&item=${item.id}&${at}&source=${WAY_IN}` }
    : { kind: 'checkout', label: `Check out · ${answer.total_text}`, style: 'filled', link: `${page}&bag=1&prefill=${prefill}&${at}${pickup}&seen=${answer.total_cents}&source=${WAY_IN}` };
  return {
    id: `order:${item.id}`, kind: 'order', look: food ? 'food' : 'shop', title: item.name, line: `${shop.name}${whereWords(place, where)}`,
    facts: [`${total}${withTax}`, ready], source: { line: `Price and hours from ${shop.name}`, credit: null, url: null },
    starts_at: slot ? new Date(slot.start_at).toISOString() : null, hide_after: earliest(now.plus({ milliseconds: HOLDS_MS }), place.until, slotGoes), link: action.link,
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
      // Also where somebody named something they avoid, whatever the shop calls itself.
      care_line: food || avoid?.length ? `We can't check ingredients. Ask ${shop.name} about allergies.` : null,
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
  // "By midnight" or "by 12:30 AM", said in the evening, is tonight's.
  return now.plus({ days: hour < 5 && now.hour >= 12 ? 1 : 0 }).set({ hour, minute, second: 0, millisecond: 0 });
}

/**
 * One order that could be placed right now.
 * @param {{ words?: string|null, by?: string|null, most_cents?: number|null, avoid?: string[]|null }} ask  as the route checked it
 * @returns {Promise<{ ideas: object[], more: boolean, seen: boolean, late: boolean }>}  `more`: others are left to look at;
 *   `seen`: there were some, all shown already; `late`: the time they said has passed
 */
async function toOrder({ user, where, now, until, shown = [], order: asked }) {
  const none = { ideas: [], more: false, seen: false, late: false };
  const by = timeToday(asked.by, now);
  if (by && by <= now) return { ...none, late: true };
  const already = new Set(shown);
  const fitting = (await offers(await shopsTakingOrders({ user, where, now }), asked.words, now, until - ROUND_MS)).flatMap((one) => {
    if (mentions(one.item, asked.avoid)) return [];
    const choice = neededChoice(one.item);
    const cents = one.item.price_cents + choice.cents;
    if (asked.most_cents && cents + Math.round((cents * one.shop.settings.tax_rate_bps) / 10000) > asked.most_cents) return [];
    const found = placeFor({ ...one, choice }, { now, by });
    return found ? [{ ...one, ...found, choice }] : [];
  });
  const id = ({ item }) => `order:${item.id}`;
  let left = inOrder(fitting, asked.words, now).filter((one) => !already.has(id(one)));
  let unread = null;
  while (left.length) {
    const batch = left.slice(0, PRICED);
    // eslint-disable-next-line no-await-in-loop -- the next ones only when none of these can be ordered
    const tried = await Promise.all(batch.map((one) => priced(one, { user, now, by, mostCents: asked.most_cents }).catch((err) => { unread = err; return { refused: 'thing' }; })));
    // A shop that can't take this person's order at all is left out with everything it sells.
    const shut = new Set(batch.filter((_, i) => tried[i].refused === 'shop').map(({ shop }) => shop.id));
    left = left.slice(PRICED).filter(({ shop }) => !shut.has(shop.id));
    const ideas = tried.filter((one) => !one.refused).map((one) => ideaOf(one, { where, now, by, avoid: asked.avoid }));
    if (ideas.length) return { ...none, ideas, more: left.length > 0 };
    if (Date.now() > until - ROUND_MS) break;
  }
  if (unread) throw unread;
  return { ...none, seen: fitting.some((one) => already.has(id(one))) };
}

/** Whether something to eat could really be suggested right now: the way in from "Something to eat" (contract, 4.4). */
async function canOrderNear({ user, where, now, until }) {
  const found = await offers(await shopsTakingOrders({ user, where, now }), null, now, until);
  return found.some((one) => placeFor({ ...one, choice: neededChoice(one.item) }, { now, by: null }));
}

module.exports = { ordersOn, toOrder, canOrderNear, SWITCH, WAY_IN };
