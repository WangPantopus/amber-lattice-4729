'use strict';

/**
 * A shop watch on one exact item (a "SavedSearch" with `filters.exact`): that item of that shop, with the options chosen, picked
 * up at that place. It waits for one of three things (`wish`): the item is back in stock, its total is at or under a price,
 * or a pickup time opens on a day. It tells once and is over then; its owner starts it again by hand.
 *
 * Whether it is so is asked of the bag itself (businessCommerce/orders.preview, which writes nothing), as its owner: so the
 * total is the one their bag would show, tax included, and what they couldn't order is never told of. Something that can't be
 * read is unknown: it changes nothing, and the watch keeps the time it was last checked (`filters.checked`).
 *
 * It has no point on the map, so nothing that looks for watches around a place ever finds one. The shop is told nothing.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { readByIds } = require('../businessMoney/shared');
const storefront = require('../businessCommerce/storefront');
const { MOST_WATCH_DAYS } = require('./savedSearchWords');
const { MOST, start, changeExactly } = require('./watchPlaces');

const WISHES = Object.freeze(['stock', 'price', 'pickup']);
const ITEM_COLUMNS = 'id, business_user_id, name, status, is_orderable, price_cents, modifiers, in_stock, track_inventory, stock_quantity';
// A check that found nothing new is written down at most this often.
const WRITE_AGAIN_MS = 25 * 60 * 1000;
const DEFAULT_ZONE = 'America/Los_Angeles';
const NO_PLACE = Object.freeze({ latitude: null, longitude: null, radius_miles: null, notify_new_matches: true });
// What of a bag's warnings says that this person can't have it, whatever the hour. That the shop is shut just now doesn't.
const NEVER = new Set(['UNPUBLISHED_BUSINESS', 'BLOCKED', 'OWN_BUSINESS']);

const orders = () => require('../businessCommerce/orders');
const refused = (message, code) => Object.assign(new Error(message), { status: 400, code });

/** The item's own sheet on its shop's page. Without a `source`: they knew this shop before the watch, so Pantopus didn't find it for them. */
const itemLink = (username, itemId) => (username ? `/b/${encodeURIComponent(username)}?order=1&item=${itemId}` : null);

/** The items these watches are for, by id. Throws when they can't be read. */
async function itemsOf(watches) {
  const rows = await readByIds([...new Set(watches.map((watch) => watch.filters.exact.item))],
    (ids) => supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS).in('id', ids));
  return new Map(rows.map((row) => [row.id, row]));
}

/** What the item's own row rules out already, so that the bag is asked only when it may say yes. */
const cantBe = (exact, row) => !row || row.status !== 'active' || row.is_orderable !== true || !storefront.inStock(row)
  || (exact.wish === 'price' && !(row.price_cents <= exact.cents));

/**
 * Whether what a watch waits for is so now, for this person.
 * @returns {Promise<{ met: boolean, sold_out?: boolean, no?: string, total_text?: string, time_text?: string }>} `no`: why they couldn't order it at all
 * @throws when it can't be read
 */
async function look(userId, exact) {
  const bag = {
    payment_mode: 'prepaid', location_id: exact.at,
    items: [{ catalog_item_id: exact.item, quantity: 1, modifier_option_ids: exact.options }],
  };
  try {
    const { settings } = await require('../businessCommerce/settings').read(exact.shop);
    const seen = await orders().preview(exact.shop, bag, { id: userId });
    const stop = seen.warnings.find((warning) => NEVER.has(warning.code));
    const pays = seen.payment_modes_available.prepaid || seen.payment_modes_available.pay_at_pickup;
    if (stop || !settings.ordering_enabled || !pays) return { met: false, no: stop?.message || "This shop isn't taking orders here." };
    if (seen.warnings.some((warning) => warning.code === 'OUT_OF_STOCK')) return { met: false, sold_out: true };
    if (exact.wish === 'price') return { met: seen.total_cents <= exact.cents, total_text: seen.total_text };
    if (exact.wish !== 'pickup') return { met: true, total_text: seen.total_text };

    const { days } = await orders().pickupSlots(exact.shop, { locationId: exact.at, prepMinutes: seen.estimated_prep_minutes });
    const slot = days.find((day) => day.date === exact.day)?.slots.find((one) => one.available);
    if (!slot) return { met: false };
    const then = await orders().preview(exact.shop, { ...bag, scheduled_for_at: slot.start_at, pickup_window_end_at: slot.end_at }, { id: userId });
    return { met: Boolean(then.scheduled_for_at) && then.warnings.every((warning) => warning.code === 'BUSINESS_CANNOT_RECEIVE'), time_text: then.scheduled_pickup_text };
  } catch (err) {
    // The item, an option or the place isn't there any more, or the shop's page is down: that is an answer. Anything else is unread.
    if (err.statusCode >= 400 && err.statusCode < 500) return { met: false, no: err.message };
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

/** @returns {Promise<boolean>} whether the owner was told. Throws when it couldn't be checked */
async function tell(watch, row, clock) {
  const { claim, settle, send, isQuietFor } = require('./shopWatches');
  const { exact, look: first, wait } = watch.filters;
  const { met } = cantBe(exact, row) ? { met: false } : await look(watch.user_id, exact);
  if (!met || first || wait) {
    await note(watch, { look: undefined, wait: met || undefined });
    return false;
  }
  if (await isQuietFor(watch, clock())) {
    await note(watch, {});
    return false;
  }
  const claimed = await claim(watch, clock());
  if (!claimed) return false;
  // Asked once more at the last moment, now that nobody else tells of it.
  let still = false;
  try {
    still = (await look(claimed.user_id, exact)).met;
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
 * Starts a watch on one exact item, or starts the one there is again.
 * @param {{ userId: string, itemId: string, optionIds?: string[], locationId?: string|null, wish: 'stock'|'price'|'pickup', cents?: number,
 *   day?: string, days?: number }} asked
 * @returns {Promise<{ watch: object, updated: boolean }>}
 * @throws {status: 400, code} WATCH_MET when it is so already, WATCH_LIMIT when ten run, WATCH_ITEM, WATCH_DAY
 */
async function startItem({ userId, itemId, optionIds = [], locationId = null, wish, cents, day, days }) {
  const { data: item, error } = await supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS).eq('id', itemId).maybeSingle();
  if (error) throw new Error(`Failed to read the item: ${error.message}`);
  if (!item || item.status !== 'active' || item.is_orderable !== true) throw refused("This item can't be ordered here any more.", 'WATCH_ITEM');
  const answer = async (read) => {
    try {
      return await read();
    } catch (err) {
      if (err.statusCode >= 400 && err.statusCode < 500) throw refused(err.message, 'WATCH_ITEM');
      throw err;
    }
  };
  const { selected } = await answer(async () => require('../businessCommerce/pricing').chosenOptions(item, optionIds));
  const place = await answer(() => orders().pickupSlots(item.business_user_id, { locationId }));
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

  const { watch, updated, full, gone } = await start({
    user_id: userId, query: item.name.slice(0, 200),
    // A pickup watch ends with its day, however far off that is.
    filters: { shops: true, exact, days: wish === 'pickup' ? MOST_WATCH_DAYS : days, until, checked: new Date().toISOString() },
  }, NO_PLACE);
  if (full) throw refused(`You can watch for up to ${MOST} things at a time. Stop one of your watches first.`, 'WATCH_LIMIT');
  if (gone) throw refused('This watch was taken off in the meantime.', 'WATCH_GONE');
  return { watch, updated };
}

module.exports = { WISHES, itemLink, itemsOf, look, goOn, tell, startItem };
