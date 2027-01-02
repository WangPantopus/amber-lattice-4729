'use strict';

/**
 * A shop watch on one exact item (a "SavedSearch" with `filters.exact`): that item of that shop, with the options chosen, picked
 * up at that place. It waits for one of three things (`wish`): the item is back in stock, its total is at or under a price,
 * or a pickup time opens on a day. It tells once and is over then; its owner starts it again by hand.
 *
 * Whether it is so is asked of the bag itself (businessCommerce/orders.preview, which writes nothing), as its owner: so the
 * total is the one their bag would show, tax included, and what they couldn't order is never told of. A coupon or a reward of
 * theirs comes off only where a bag asks for it, and this one doesn't. Something that can't be read is unknown: it changes
 * nothing, and the watch keeps the time it was last checked (`filters.checked`).
 *
 * Asking the bag is dear, so first the items, shops and places of a thousand watches are read together. The bag is asked when
 * something of theirs changed since the last time (`filters.asked`), or some hours after it.
 *
 * It has no point on the map, so nothing that looks for watches around a place ever finds one. The shop is told nothing.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { readByIds } = require('../businessMoney/shared');
const storefront = require('../businessCommerce/storefront');
const stockSplit = require('../businessCommerce/stockSplit');
const { MOST_WATCH_DAYS } = require('./savedSearchWords');
const { MOST, start, changeExactly } = require('./watchPlaces');

const WISHES = Object.freeze(['stock', 'price', 'pickup']);
const ITEM_COLUMNS = 'id, business_user_id, name, status, is_orderable, price_cents, modifiers, in_stock, track_inventory, stock_quantity, '
  + 'external_provider, fulfillment_modes, prep_minutes, available_at_location_ids, details';
// A check that found nothing new is written down at most this often.
const WRITE_AGAIN_MS = 25 * 60 * 1000;
// What no row here shows (a block, a payout account) is found by asking again after so long, not all of them in one run.
const ASK_AGAIN_MS = 6 * 60 * 60 * 1000;
const SPREAD_MS = 2 * 60 * 60 * 1000;
const DEFAULT_ZONE = 'America/Los_Angeles';
const NO_PLACE = Object.freeze({ latitude: null, longitude: null, radius_miles: null, notify_new_matches: true });
// What of a bag's warnings says that this person can't have it, whatever the hour. That the shop is shut just now doesn't.
const NEVER = new Set(['UNPUBLISHED_BUSINESS', 'BLOCKED', 'OWN_BUSINESS']);

// These say how things are. A limit (429), a timeout or a fault says nothing.
const ANSWERS = new Set([400, 403, 404, 409, 410, 422]);
const isAnswer = (err) => ANSWERS.has(err?.statusCode);

const orders = () => require('../businessCommerce/orders');
const refused = (message, code) => Object.assign(new Error(message), { status: 400, code });

/** The item's own sheet on its shop's page. Without a `source`: they knew this shop before the watch, so Pantopus didn't find it for them. */
const itemLink = (username, itemId) => (username ? `/b/${encodeURIComponent(username)}?order=1&item=${itemId}` : null);

/**
 * What a page of watches rests on, read together. Throws when it can't be read.
 * @returns {Promise<(watch: object) => { cant: boolean, mark: string, slots: () => Promise<object> }>} `cant`: the rows rule it out already, without the
 *   bag. `mark`: what of it the total and the stock come from, so another mark is something new. `slots`: the shop's pickup times, read once for all
 */
async function factsOf(watches) {
  const of = (key) => [...new Set(watches.map((watch) => watch.filters.exact[key]))];
  const settingsOf = require('../businessCommerce/settings');
  const [items, shops, places] = await Promise.all([
    readByIds(of('item'), (ids) => supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS).in('id', ids)),
    readByIds(of('shop'), (ids) => supabaseAdmin.from('BusinessProfile').select('business_user_id, is_published, commerce_settings').in('business_user_id', ids)),
    readByIds(of('at'), (ids) => supabaseAdmin.from('BusinessLocation').select('id, is_active').in('id', ids)),
  ]);
  const itemOf = new Map(items.map((row) => [row.id, row]));
  const shopOf = new Map(shops.map((row) => [row.business_user_id, { ...row, settings: settingsOf.resolve(row.commerce_settings) }]));
  const open = new Set(places.filter((row) => row.is_active).map((row) => row.id));
  const lists = new Map();
  return ({ filters: { exact } }) => {
    const item = itemOf.get(exact.item);
    const shop = shopOf.get(exact.shop);
    const cant = !item || item.status !== 'active' || item.is_orderable !== true || !storefront.inStock(item)
      || !shop?.is_published || !shop.settings.ordering_enabled || Boolean(exact.at && !open.has(exact.at))
      || (exact.wish === 'price' && !(item.price_cents <= exact.cents));
    return {
      cant,
      mark: cant ? null : [item.price_cents, stockSplit.optionsNow(item, exact.at), item.fulfillment_modes, item.prep_minutes, item.available_at_location_ids, shop.commerce_settings, ...(item.details?.batch ? [item.details.batch.from, item.details.batch.until] : [])],
      slots: () => {
        // Only one with a batch has times of its own.
        const own = item.details?.batch ? [item.id] : [];
        const key = `${exact.shop}:${exact.at}:${item.prep_minutes}:${own}`;
        if (!lists.has(key)) lists.set(key, orders().pickupSlots(exact.shop, { locationId: exact.at, prepMinutes: item.prep_minutes, itemIds: own }));
        return lists.get(key);
      },
    };
  };
}

const openSlot = ({ days }, day) => days.find((one) => one.date === day)?.slots.find((slot) => slot.available) || null;
const markOf = (mark) => crypto.createHash('sha1').update(JSON.stringify(mark)).digest('base64url').slice(0, 10);

/**
 * Whether what a watch waits for is so now, for this person: asked of the bag.
 * @returns {Promise<{ met: boolean, sold_out?: boolean, no?: string, total_text?: string, time_text?: string }>} `no`: why they couldn't order it at all
 * @throws when it can't be read, or a limit refused to say
 */
async function look(userId, exact) {
  const bag = {
    payment_mode: 'prepaid', location_id: exact.at,
    items: [{ catalog_item_id: exact.item, quantity: 1, modifier_option_ids: exact.options }],
  };
  try {
    const { settings } = await require('../businessCommerce/settings').read(exact.shop);
    let slot = null;
    if (exact.wish === 'pickup') {
      const { data: item, error } = await supabaseAdmin.from('BusinessCatalogItem').select('prep_minutes').eq('id', exact.item).maybeSingle();
      if (error) throw new Error(`Failed to read the item: ${error.message}`);
      slot = openSlot(await orders().pickupSlots(exact.shop, { locationId: exact.at, prepMinutes: item?.prep_minutes, itemIds: [exact.item] }), exact.day);
    }
    const seen = await orders().preview(exact.shop, { ...bag, ...(slot ? { scheduled_for_at: slot.start_at, pickup_window_end_at: slot.end_at } : {}) }, { id: userId });
    const stop = seen.warnings.find((warning) => NEVER.has(warning.code));
    const pays = seen.payment_modes_available.prepaid || seen.payment_modes_available.pay_at_pickup;
    if (stop || !settings.ordering_enabled || !pays) return { met: false, no: stop?.message || "This shop isn't taking orders here." };
    if (seen.warnings.some((warning) => warning.code === 'OUT_OF_STOCK')) return { met: false, sold_out: true };
    if (exact.wish === 'price') return { met: seen.total_cents <= exact.cents, total_text: seen.total_text };
    if (exact.wish !== 'pickup') return { met: true, total_text: seen.total_text };
    // Only the shop's card payments may still be off: it can be paid at the counter then.
    return { met: Boolean(slot && seen.scheduled_for_at) && seen.warnings.every((warning) => warning.code === 'BUSINESS_CANNOT_RECEIVE'), time_text: seen.scheduled_pickup_text };
  } catch (err) {
    // The size they wait for is there, and sold out for now.
    if (err.details?.option_sold_out) return { met: false, sold_out: true };
    // The item, an option or the place isn't there any more, or the shop's page is down: that is an answer. Anything else is unread.
    if (isAnswer(err)) return { met: false, no: err.message };
    throw err;
  }
}

/** Keeps what a check found, unless there is nothing new to keep. */
async function note(watch, found) {
  const { filters } = watch;
  const same = Object.keys(found).every((key) => filters[key] === found[key]);
  if (same && Date.now() - Date.parse(filters.checked) < WRITE_AGAIN_MS) return watch;
  return changeExactly(watch, { filters: { ...found, checked: new Date().toISOString() } });
}

/**
 * Its owner let it go on after a pause: what is so already isn't told of, only what becomes so from here on (`filters.wait`:
 * it has to stop being so first). Until this could be read, `filters.look` says that it is still to be done.
 */
async function goOn(watch) {
  const { met } = await look(watch.user_id, watch.filters.exact);
  return await note(watch, { look: undefined, wait: met || undefined }) || watch;
}

const restMs = (watch) => ASK_AGAIN_MS + (parseInt(String(watch.id).slice(0, 4), 16) / 0xffff) * SPREAD_MS;

/**
 * @param {{ cant: boolean, mark: any[], slots: Function }} facts  factsOf's, of this watch
 * @returns {Promise<boolean>} whether the owner was told. Throws when it couldn't be checked
 */
async function tell(watch, facts, clock) {
  const { claim, settle, send, isQuietFor, mayTell } = require('./shopWatches');
  const { exact, look: first, wait, asked, asked_at: askedAt } = watch.filters;
  let slot = null;
  if (!facts.cant && exact.wish === 'pickup') {
    try {
      slot = openSlot(await facts.slots(), exact.day);
    } catch (err) {
      if (!isAnswer(err)) throw err;
    }
  }
  if (facts.cant || (exact.wish === 'pickup' && !slot)) {
    await note(watch, { look: undefined, wait: undefined, asked: undefined, asked_at: undefined });
    return false;
  }
  const mark = markOf([facts.mark, slot?.start_at]);
  // Nothing of it changed since the bag was asked: the answer from then stands.
  if (!first && asked === mark && clock() - Date.parse(askedAt) < restMs(watch)) {
    await note(watch, {});
    return false;
  }
  if (!first && !wait && await isQuietFor(watch, clock())) {
    await note(watch, {});
    return false;
  }
  const { met } = await look(watch.user_id, exact);
  if (!met || first || wait) {
    await note(watch, { look: undefined, wait: met || undefined, asked: mark, asked_at: new Date(clock()).toISOString() });
    return false;
  }
  // The night may have begun while it was asked, or everything been paused.
  if (!await mayTell(watch, clock())) return false;
  const claimed = await claim(watch, clock());
  if (!claimed) return false;
  // Asked once more at the last moment, now that nobody else tells of it.
  let still = false;
  try {
    still = (await look(claimed.user_id, exact)).met && await mayTell(claimed, clock());
  } finally {
    if (!still) await settle(claimed, false);
  }
  if (!still) return false;
  const { data: shop } = await supabaseAdmin.from('User').select('username').eq('id', exact.shop).maybeSingle();
  await send(claimed, {
    link: itemLink(shop?.username, exact.item) || '/app/saved',
    metadata: { itemId: exact.item, businessId: exact.shop },
  });
  return true;
}

/** The day a pickup watch is for, and when it ends. */
function pickupDay(day, zone) {
  const date = DateTime.fromISO(String(day || ''), { zone });
  const today = DateTime.now().setZone(zone).startOf('day');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day)) || !date.isValid) throw refused('Choose a day.', 'WATCH_DAY');
  if (date < today) throw refused('That day is over. Choose another one.', 'WATCH_DAY');
  if (date > today.plus({ days: MOST_WATCH_DAYS - 1 })) throw refused(`Choose a day in the next ${MOST_WATCH_DAYS} days.`, 'WATCH_DAY');
  return date.plus({ days: 1 }).toUTC().toISO();
}

const ALREADY = {
  stock: () => "It's in stock now, so there's nothing to wait for.",
  price: ({ total_text: total }) => `It comes to ${total} now, so there's nothing to wait for.`,
  pickup: ({ time_text: time }) => `You can already pick it up that day: ${time}.`,
};

/**
 * What a watch on one exact item would be, and how things stand now. Nothing is started or written.
 * @param {{ userId: string, itemId: string, optionIds?: string[], locationId?: string|null, wish: 'stock'|'price'|'pickup', cents?: number,
 *   day?: string, days?: number }} asked
 * @returns {Promise<{ item: object, exact: object, until: string|undefined, price_cents: number, now: object }>} `price_cents`: the item with its options
 * @throws {status: 400, code} WATCH_MET when it is so already, WATCH_ITEM, WATCH_DAY
 */
async function readItem({ userId, itemId, optionIds = [], locationId = null, wish, cents, day }) {
  const { data: item, error } = await supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS).eq('id', itemId).maybeSingle();
  if (error) throw new Error(`Failed to read the item: ${error.message}`);
  if (!item || item.status !== 'active' || item.is_orderable !== true) throw refused("This item can't be ordered here any more.", 'WATCH_ITEM');
  const answer = async (read) => {
    try {
      return await read();
    } catch (err) {
      if (isAnswer(err)) throw refused(err.message, 'WATCH_ITEM');
      throw err;
    }
  };
  const { selected, cents: optionCents } = await answer(async () => require('../businessCommerce/pricing').chosenOptions(item, optionIds, { soldOutToo: true }));
  const place = await answer(() => orders().pickupSlots(item.business_user_id, { locationId, itemIds: item.details?.batch ? [item.id] : [] }));
  const zone = place.timezone || DEFAULT_ZONE;
  if (wish === 'pickup' && !place.scheduled_pickup_enabled) throw refused("This shop doesn't take orders for a later time.", 'WATCH_DAY');
  const until = wish === 'pickup' ? pickupDay(day, zone) : undefined;

  const { data: shop } = await supabaseAdmin.from('User').select('name, username').eq('id', item.business_user_id).maybeSingle();
  const exact = {
    item: item.id, shop: item.business_user_id, at: place.location_id, options: selected.map((one) => `${one.group_id}:${one.option_id}`).sort(), wish,
    ...(wish === 'price' ? { cents } : {}), ...(wish === 'pickup' ? { day } : {}), tz: zone,
    picked: selected.map((one) => one.option_name).join(', ').slice(0, 200) || undefined, shop_name: String(shop?.name || shop?.username || '').slice(0, 100) || undefined,
  };
  const now = await look(userId, exact);
  if (now.no) throw refused(now.no, 'WATCH_ITEM');
  if (now.met) throw refused(ALREADY[wish](now), 'WATCH_MET');
  return { item, exact, until, price_cents: item.price_cents + optionCents, now };
}

/**
 * Starts a watch on one exact item, or starts the one there is again. `days`: for how long.
 * @returns {Promise<{ watch: object, updated: boolean }>}
 * @throws what readItem throws, and WATCH_LIMIT when ten run
 */
async function startItem({ days, ...asked }) {
  const { item, exact, until } = await readItem(asked);
  const { userId, wish } = asked;
  const { watch, updated, full, gone } = await start({
    user_id: userId, query: item.name.slice(0, 200),
    // A pickup watch ends with its day, however far off that is.
    filters: { shops: true, exact, days: wish === 'pickup' ? MOST_WATCH_DAYS : days, until, checked: new Date().toISOString() },
  }, NO_PLACE);
  if (full) throw refused(`You can watch for up to ${MOST} things at a time. Stop one of your watches first.`, 'WATCH_LIMIT');
  if (gone) throw refused('This watch was taken off in the meantime.', 'WATCH_GONE');
  return { watch, updated };
}

module.exports = { WISHES, itemLink, factsOf, look, goOn, tell, readItem, startItem };
