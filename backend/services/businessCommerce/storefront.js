'use strict';

/**
 * What a business's public page and its catalog editor carry for ordering (Wave D, wire contract 3.1; addendum O15).
 *
 *  - The public page: a `commerce` object (whether the business takes orders now and how they can be paid) and, on each
 *    catalog item, whether it can be ordered, its options and whether it is in stock. Never how many are left: only
 *    in stock, and running low (3 or fewer), so nobody can read a shop's daily sales off its page.
 *  - The catalog editor: the same fields, with the count, for the team; and the checks on what a team may save.
 * The page helpers never throw: a page still loads, without these keys, when they can't be read.
 */

const Joi = require('joi');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const settingsOf = require('./settings');
const { soldAtOf, pickupAt } = require('./soldAt');
const batches = require('./batch');
const returnRules = require('./returnRules');
const itemDelivery = require('./itemDelivery');
const stockSplit = require('./stockSplit');
const { ORDERABLE_KINDS, MIN_ORDERABLE_CENTS, publicModes } = require('./orderableItems');

const MAX_PAGE_ITEMS = 300;
const COMMERCE_COLUMNS = 'category_id, is_orderable, fulfillment_modes, modifiers, track_inventory, stock_quantity, in_stock, prep_minutes, '
  + 'available_at_location_ids, external_provider, last_synced_at, updated_at, details, big_item_cents';
// A count typed by hand is taken at its word this long. (`updated_at` is the item's last change of any kind, a sale included,
// so a count called old is at least this old; one hidden by a later edit of the price isn't found.)
const COUNT_GOOD_FOR_MS = 7 * 24 * 60 * 60 * 1000;
// The registers that tell their stock (posSync). Each is read whole about once a day, and says so on every item it still has: after two days without
// it, it stopped, and what sold there since isn't known here.
const COUNTING_REGISTERS = new Set(['square', 'shopify']);
const REGISTER_GOOD_FOR_MS = 48 * 60 * 60 * 1000;
const KEYS = ['is_orderable', 'fulfillment_modes', 'modifiers', 'track_inventory', 'stock_quantity', 'in_stock', 'prep_minutes'];

const tracked = (item) => item.track_inventory === true && Number.isSafeInteger(item.stock_quantity);
const optionsOf = (group) => (Array.isArray(group?.options) ? group.options : []);
/** Something that has to be chosen, of which nothing is left: every size is sold out, and so the item is. */
const nothingToChoose = (modifiers) => (Array.isArray(modifiers) ? modifiers : [])
  .some((group) => group.required === true && optionsOf(group).length > 0 && optionsOf(group).every((option) => option.sold_out === true));
/**
 * Whether it can be had: also not where its batch is over (batch.js), for whoever reads the item's `details`. (Where an item was read without its
 * options, only its own stock is asked.)
 */
const inStock = (item) => item.in_stock !== false && (!tracked(item) || item.stock_quantity > 0) && !nothingToChoose(stockSplit.optionsNow(item))
  && !batches.isOver(item) && !batches.isUncounted(item);
const lowStock = (item) => inStock(item) && tracked(item) && item.stock_quantity <= 3;
const fromRegister = (item) => COUNTING_REGISTERS.has(item.external_provider);
/**
 * Its count is too old to go by, whether or not something is left of it. By hand: nobody typed it or said that it is still right for a week
 * (`details.counted_at`; nothing about the item has changed for a week where that isn't known, see countTime). By a register: it hasn't been read for two days, or nobody
 * can say when. An item read without `last_synced_at` is never called old for its register.
 */
const countIsOld = (item, nowMs = Date.now()) => {
  if (!tracked(item)) return false;
  if (!fromRegister(item)) return !(nowMs - Date.parse(item.details?.counted_at || item.details?.count_since || item.updated_at) <= COUNT_GOOD_FOR_MS);
  return item.last_synced_at !== undefined && !(nowMs - Date.parse(item.last_synced_at) <= REGISTER_GOOD_FOR_MS);
};
/** Counted by hand, and nobody has said when: from before `counted_at` was kept. A sale since then has made it look new, so it may be as old as any. */
const countIsUndated = (item) => tracked(item) && !fromRegister(item) && !item.details?.counted_at;
/** No order with it is accepted by itself (stockCheck.js): its count is old, or nobody can say how old it is. */
const looksFirst = (item, nowMs = Date.now()) => countIsOld(item, nowMs) || countIsUndated(item);
/** It may have run out since it was counted. */
const oldCount = (item, nowMs = Date.now()) => inStock(item) && countIsOld(item, nowMs);
/**
 * What a save of `next` changes in an item's `details` for the time of its count, or null for nothing. A number typed in is counted now; `counted`: also the
 * same number, said to be still right. Any other change leaves the time as it was. Where nobody has said when it was counted, it still isn't said, but the
 * day it last changed before is kept (`count_since`), so that a new description doesn't make it look new.
 */
function countTime(row, next, { counted = false, at = new Date().toISOString() } = {}) {
  const now = { ...row, ...next };
  if (!tracked(now) || fromRegister(row)) return null;
  const typed = Number.isSafeInteger(next.stock_quantity) && (counted || next.stock_quantity !== row.stock_quantity || row.track_inventory !== true);
  if (typed) return { counted_at: at };
  return !row.details?.counted_at && !row.details?.count_since && row.updated_at ? { count_since: new Date(row.updated_at).toISOString() } : null;
}
/** What the shop's team reads beside an old count, or null. */
const oldCountNote = (item) => (oldCount(item)
  ? `${fromRegister(item) ? "Your register hasn't sent this count for over two days." : 'This count is over a week old.'} Check it first.` : null);

/** An item's options as a buyer sees them: never the POS's own ids. */
function publicModifiers(modifiers) {
  return (Array.isArray(modifiers) ? modifiers : []).map((group) => ({
    id: String(group.id), name: String(group.name || ''), required: group.required === true, max_select: Math.max(1, Number(group.max_select) || 1),
    options: (Array.isArray(group.options) ? group.options : []).map((option) => ({
      id: String(option.id), name: String(option.name || ''), price_delta_cents: Number.isSafeInteger(option.price_delta_cents) ? option.price_delta_cents : 0,
      ...(option.sold_out === true ? { sold_out: true } : {}),
    })),
  }));
}

const nameOf = (one) => String(one?.name || '').trim().toLowerCase();

/**
 * An item's options about to be written, with "sold out" where it stood before. That mark is set on the option by the shop, by itself
 * (`orders.quickStockToggle`): the item's form, a register's sync and an import write the options without knowing of it, and must not take it away.
 * The same option by its id, or by its name under the same name of a group where the ids are new.
 */
function keepSoldOut(next, before) {
  const marked = (Array.isArray(before) ? before : []).flatMap((group) => optionsOf(group).filter((option) => option.sold_out === true).map((option) => ({ group, option })));
  return (Array.isArray(next) ? next : []).map((group) => ({ ...group, options: optionsOf(group).map(({ sold_out: said, ...option }) => {
    const was = marked.some((one) => (String(one.group.id) === String(group.id) && String(one.option.id) === String(option.id))
      || (nameOf(one.group) === nameOf(group) && nameOf(one.option) === nameOf(option)));
    return (said ?? was) === true ? { ...option, sold_out: true } : option;
  }) }));
}

/**
 * The page's catalog and its `commerce` object, read here in one go. `columns` is the page's own select list;
 * `featuredFirst`: how the page orders its items (featured first, or plain sort order). The page carries the active
 * catalog, up to `most` items from `offset`, whether or not the business takes orders (`limit`: fewer while ordering is off),
 * and `total` says how many there are. `ids`: only these items. Never throws: when the items, or what of them can be ordered,
 * couldn't be read, `unread` is true and `commerce` says so (`catalog_unread`), so a page never passes that off as a shop
 * with nothing to sell.
 * `ways`: the services whose business chose more than booking, by item id, for serviceBooking.attachWays. Never part of an answer.
 * @returns {Promise<{ items: object[], total: number, commerce: object|undefined, unread?: boolean, ways?: Map }>}
 */
async function forPage({ businessUserId, columns, featuredFirst = false, locations = [], profile = null, most = MAX_PAGE_ITEMS, limit = most, offset = 0, ids = null }) {
  let total = 0;
  const readItems = async (select, size) => {
    let query = supabaseAdmin.from('BusinessCatalogItem').select(select, { count: 'exact' }).eq('business_user_id', businessUserId).eq('status', 'active');
    if (ids) query = query.in('id', ids);
    if (featuredFirst) query = query.order('is_featured', { ascending: false });
    const { data, error, count } = await query.order('sort_order').order('id').range(offset, offset + size - 1);
    // Asked for what comes after the last item: there is nothing there.
    if (error?.code === 'PGRST103') return [];
    if (error) throw new Error(error.message);
    total = count ?? offset + (data || []).length;
    return data || [];
  };
  // The page as it was before ordering: its first items, with none of the ordering keys.
  const plain = () => readItems(columns, limit)
    .then((items) => ({ items, total, commerce: undefined }), () => ({ items: [], total: 0, commerce: undefined, unread: true }));
  let read = null;
  try {
    read = await settingsOf.read(businessUserId);
    if (!read.profile) return plain();
    const { chosenOf } = require('../scheduling/serviceWays');
    const [rows, { data: categories }] = await Promise.all([
      readItems(`${columns}, ${COMMERCE_COLUMNS}`, read.settings.ordering_enabled ? most : limit),
      supabaseAdmin.from('BusinessCatalogCategory').select('id, name').eq('business_user_id', businessUserId).limit(500),
    ]);
    const categoryName = new Map((categories || []).map((c) => [c.id, c.name]));
    const unread = (err) => { logger.warn('businessCommerce.item_delivery_unread', { businessUserId, error: err.message }); return Object.assign(() => null, { unread: true }); };
    const [soldAt, brought, shipped] = await Promise.all([
      soldAtOf(businessUserId, rows),
      // The page loads without it.
      itemDelivery.forItems({ businessUserId, read, rows, asksFirst: looksFirst }).catch(unread),
      itemDelivery.shippedItems({ businessUserId, read, rows }).catch(unread),
    ]);
    // What the shop says about sending something back (returnRules.js), and of each item whether it can be.
    const returning = returnRules.resolve(read.profile.commerce_settings);
    const sends = rows.some((item) => (item.fulfillment_modes || []).some((way) => ['local_delivery', 'shipping'].includes(way)));
    const rule = returnRules.words(returning, { sent: sends });
    const decorated = rows.map((item) => {
      // How many are left stays here: the page gets in stock and running low.
      const { category_id: _c, is_orderable: _o, fulfillment_modes: _f, modifiers: _m, track_inventory: _t, stock_quantity: _q, in_stock: _s,
        prep_minutes: _p, available_at_location_ids: _l, external_provider: _e, updated_at: _u, last_synced_at: _y, details: _d, big_item_cents: _b, ...row } = item;
      const at = soldAt(item);
      const batch = batches.publicView(item);
      const delivery = inStock(item) ? brought(item, at) : null;
      const shipping = inStock(item) ? shipped(item, at) : null;
      return {
        ...row,
        category_id: item.category_id || null,
        category_name: item.category_id ? categoryName.get(item.category_id) || null : null,
        // Sold at none of the business's locations any more: there is nowhere to pick it up.
        is_orderable: item.is_orderable === true && at?.length !== 0,
        // Null: at every location.
        sold_at_location_ids: at,
        fulfillment_modes: publicModes(item.fulfillment_modes),
        in_stock: inStock(item),
        track_inventory: item.track_inventory === true,
        // "Few left" is a promise about a number, so not one that nobody has looked at for a week.
        low_stock: lowStock(item) && !oldCount(item),
        ...(oldCount(item) ? { stock_unsure: true } : {}),
        // A shop that accepts by itself doesn't here: said with how it can be had.
        ...(looksFirst(item) ? { looks_first: true } : {}),
        prep_minutes: Number.isSafeInteger(item.prep_minutes) ? item.prep_minutes : null,
        // A size of which none is left is sold out, as one that the shop marked. Never how many there are.
        modifiers: publicModifiers(stockSplit.optionsNow(item)),
        ...(batch ? { batch } : {}),
        ...(delivery ? { delivery } : {}),
        ...(shipping ? { shipping } : {}),
        ...(rule && ORDERABLE_KINDS.includes(item.kind) ? { returns: returnRules.itemWords(returning, item, rule) } : {}),
      };
    });
    // Open or closed is said of the place an order without a place of its own goes to.
    const pickup = pickupAt(locations, profile?.primary_location_id || read.profile.primary_location_id);
    const ways = new Map(rows.map((item) => [item.id, { ways: chosenOf(item), available_at_location_ids: item.available_at_location_ids }]).filter(([, one]) => one.ways.length));
    const { ways: brings, items } = itemDelivery.waysOf(decorated, brought, shipped);
    return { items, total, ways, commerce: { ...settingsOf.publicView(read.settings, { payoutReady: read.payoutReady, openNow: pickup ? pickup.is_open_now : null, locationId: pickup?.id, locations: locations.map((l) => l.id) }), ...(brings.length ? { ways: brings } : {}), ...(rule ? { returns_text: rule.title } : {}) } };
  } catch (err) {
    logger.warn('businessCommerce.page_keys_unread', { businessUserId, error: err.message });
    // Nothing is offered for ordering without its stock: the items as they are, where at least they can be read, and the word.
    const { items, total: found } = await plain();
    const view = settingsOf.publicView(read ? read.settings : settingsOf.resolve(null), { payoutReady: read?.payoutReady, openNow: false });
    return { items, total: found, unread: true, commerce: { ...view, prepaid_available: false, pay_at_pickup_available: false, catalog_unread: true } };
  }
}

// ── The catalog editor ───────────────────────────────────────

const ID = Joi.string().pattern(/^[A-Za-z0-9_-]{1,40}$/);
const modifiersSchema = Joi.array().max(8).items(Joi.object({
  id: ID.required(),
  name: Joi.string().trim().min(1).max(60).required(),
  required: Joi.boolean().default(false),
  max_select: Joi.number().integer().min(1).max(20).default(1),
  options: Joi.array().min(1).max(20).items(Joi.object({
    id: ID.required(),
    name: Joi.string().trim().min(1).max(60).required(),
    price_delta_cents: Joi.number().integer().min(0).max(1000000).default(0),
    external_id: Joi.string().max(120).allow(null).optional(),
    sold_out: Joi.boolean().optional(),
  })).required(),
}));

/** The keys the item create and update bodies gain (routes/businesses.js). */
const itemKeys = {
  is_orderable: Joi.boolean().optional(),
  fulfillment_modes: Joi.array().items(Joi.string().valid('pickup')).min(1).max(1).optional(),
  in_stock: Joi.boolean().optional(),
  track_inventory: Joi.boolean().optional(),
  stock_quantity: Joi.number().integer().min(0).max(100000).optional().allow(null),
  prep_minutes: Joi.number().integer().min(1).max(240).optional().allow(null),
  modifiers: modifiersSchema.optional(),
  // A count for each size (stockSplit.js); null goes back to one count. Not a column.
  option_counts: Joi.object({
    group_id: ID.required(),
    counts: Joi.array().max(20).unique('option_id').items(Joi.object({
      option_id: ID.required(),
      left: Joi.number().integer().min(0).max(stockSplit.MOST).required(),
      seen: Joi.number().integer().optional().allow(null),
    })).required(),
  }).optional().allow(null),
};

/**
 * Checks the ordering fields of an item about to be saved, against the item as it will stand (`current` is the stored
 * row for an update, {} for a create). Answers null, or { error, code, field } for a 400.
 */
function checkItem(body, current = {}) {
  const next = { ...current, ...body };
  const refuse = (field, error) => ({ error, code: 'VALIDATION', field });
  if (Array.isArray(body.modifiers)) {
    const groups = body.modifiers.map((g) => g.id);
    if (new Set(groups).size !== groups.length) return refuse('modifiers', 'Each group of options needs its own id.');
    const options = body.modifiers.flatMap((g) => g.options.map((o) => o.id));
    if (new Set(options).size !== options.length) return refuse('modifiers', 'Each option needs its own id.');
    if (body.modifiers.some((g) => g.max_select > g.options.length)) return refuse('modifiers', "A group can't allow more choices than it has options.");
  }
  if (next.is_orderable === true) {
    if (!ORDERABLE_KINDS.includes(next.kind || 'service')) return refuse('is_orderable', 'Only products and menu items can be ordered for pickup.');
    if (!Number.isSafeInteger(next.price_cents) || next.price_cents < MIN_ORDERABLE_CENTS || next.price_max_cents) {
      return refuse('is_orderable', 'Give it one fixed price of at least $0.50 before people can order it.');
    }
  }
  // Counted by size, the total is worked out as it is saved (stockSplit.forSave).
  if (!body.option_counts && next.track_inventory === true && !Number.isSafeInteger(next.stock_quantity)) return refuse('stock_quantity', 'Enter how many you have.');
  return null;
}

/** What saving `body` writes for the ordering fields: a count of 0 is sold out; turning the count off clears it. `current`: the stored row, for an update. */
function itemWrites(body, current = {}) {
  const out = {};
  for (const key of KEYS) if (body[key] !== undefined) out[key] = body[key];
  if (out.modifiers) out.modifiers = keepSoldOut(out.modifiers, current?.modifiers);
  if (out.track_inventory === false) out.stock_quantity = null;
  if (Number.isSafeInteger(out.stock_quantity) && out.stock_quantity === 0) out.in_stock = false;
  // A count typed in for an item that had run out puts it back on sale, unless the same save says it is sold out.
  else if (Number.isSafeInteger(out.stock_quantity) && out.stock_quantity > 0 && body.in_stock === undefined) out.in_stock = true;
  return out;
}

/** An item as the team's catalog lists it: the search column left out, and whether it is running low. */
function teamItem(item) {
  if (!item) return item;
  const { search_tsv: _search, ...rest } = item;
  // Which ways a service has is read and changed in its own sheet alone.
  if (rest.details?.service_ways) rest.details = Object.fromEntries(Object.entries(rest.details).filter(([key]) => key !== 'service_ways'));
  const batch = batches.teamView(rest);
  const old = oldCountNote(rest);
  const counts = stockSplit.teamView(rest);
  // `by_hand`: the shop can say itself that it is still right; a register's count is the register's.
  return { ...rest, low_stock: lowStock(rest), ...(batch ? { batch } : {}), ...(counts ? { option_counts: counts } : {}), ...(old ? { old_count: { note: old, by_hand: !fromRegister(rest) } } : {}),
    ...(countIsUndated(rest) && inStock(rest) ? { count_undated: true } : {}) };
}

module.exports = { forPage, publicModifiers, itemKeys, checkItem, itemWrites, teamItem, inStock, lowStock, oldCount, countIsOld, countIsUndated, looksFirst, countTime, oldCountNote, nothingToChoose, keepSoldOut, KEYS, MAX_PAGE_ITEMS };
