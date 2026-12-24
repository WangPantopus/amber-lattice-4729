'use strict';

/**
 * A business's own list of what it sells, as its team manages it (routes/businesses.js, /:businessId/catalog/items):
 * reading it a page at a time, one item, the order of the items, and one change to many of them.
 */

const Joi = require('joi');
const supabaseAdmin = require('../config/supabaseAdmin');
const storefrontPage = require('./businessCommerce/storefront');
const serviceBooking = require('./scheduling/serviceBooking');
const { readByIds } = require('./businessMoney/shared');
const { MAX_LOCATIONS } = require('./businessCommerce/soldAt');

const TABLE = 'BusinessCatalogItem';
const COLUMNS = '*, category:category_id (id, name, slug)';
const STATUSES = ['active', 'draft', 'archived'];
// The apps out before this release ask for no limit and show only what comes, so an unasked page is a long one. The Data
// API answers 1,000 rows at most.
const PAGE = 500;
const MAX_PAGE = 1000;
// Items one bulk change or one new order may name.
const MAX_BULK = 500;
const MAX_ORDER = 2000;
// price_cents and price_max_cents are 32-bit whole numbers.
const MAX_PRICE_CENTS = 2147483647;

const whole = (value, fallback, least, most) => {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) ? Math.min(Math.max(n, least), most) : fallback;
};

/** The statuses asked for ("active", or "active,draft"); null when none is one of ours. */
function statusesOf(asked) {
  const wanted = String(asked || '').split(',').map((part) => part.trim()).filter((part) => STATUSES.includes(part));
  return wanted.length ? wanted : null;
}

/**
 * One page of the catalog, in its own order. Archived items come only when asked for by status: they used to take places in
 * the first page, and every app left them out after reading them.
 * @returns {Promise<{ items: object[], total: number }>}  `total` is how many there are in all
 */
async function listItems(businessId, { kind, category_id: categoryId, status, is_featured: featured, limit, offset } = {}) {
  const from = whole(offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const size = whole(limit, PAGE, 1, MAX_PAGE);
  let query = supabaseAdmin.from(TABLE).select(COLUMNS, { count: 'exact' })
    .eq('business_user_id', businessId)
    .in('status', statusesOf(status) || ['active', 'draft'])
    .order('sort_order')
    // Items never put in order share a place: without a second key a page could repeat one and miss another.
    .order('id')
    .range(from, from + size - 1);
  if (kind) query = query.eq('kind', kind);
  if (categoryId) query = query.eq('category_id', categoryId);
  if (featured === 'true') query = query.eq('is_featured', true);
  const { data, error, count } = await query;
  // A page past the end is empty, not a failure.
  if (error?.code === 'PGRST103') return { items: [], total: from };
  if (error) throw error;
  const items = await serviceBooking.attachOwnerBooking((data || []).map(storefrontPage.teamItem));
  return { items, total: count ?? items.length };
}

/** One item of this business, archived or not; null when there is none. */
async function readItem(businessId, itemId) {
  const { data, error } = await supabaseAdmin.from(TABLE).select(COLUMNS)
    .eq('id', itemId).eq('business_user_id', businessId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [item] = await serviceBooking.attachOwnerBooking([storefrontPage.teamItem(data)]);
  return item;
}

/** The place after the last item: a new item goes there unless its app says where. */
async function nextPlace(businessId) {
  const { data, error } = await supabaseAdmin.from(TABLE).select('sort_order').eq('business_user_id', businessId)
    .in('status', ['active', 'draft']).order('sort_order', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data ? Math.min((data.sort_order ?? 0) + 1, MAX_PRICE_CENTS) : 0;
}

/** Why these prices can't be saved, or null. `current` is the stored item for an edit, which may send only one of them. */
function priceProblem(body, current = {}) {
  if (body.price_cents === undefined && body.price_max_cents === undefined) return null;
  const { price_cents: price, price_max_cents: most } = { ...current, ...body };
  if (most == null) return null;
  if (price == null) return 'Enter the price too, or leave the max price empty.';
  return most < price ? 'The max price must be more than the price.' : null;
}

const reorderSchema = Joi.object({
  items: Joi.array().items(Joi.object({
    id: Joi.string().uuid().required(),
    sort_order: Joi.number().integer().min(0).max(MAX_PRICE_CENTS).required(),
  })).min(1).max(MAX_ORDER).required(),
});

/** Saves the order of these items, all or none. @returns {Promise<number>} how many of them are this business's */
async function reorderItems(businessId, items) {
  const { data, error } = await supabaseAdmin.rpc('reorder_business_catalog_items', { p_business_id: businessId, p_items: items });
  if (error) throw error;
  return data;
}

const bulkSchema = Joi.object({
  item_ids: Joi.array().items(Joi.string().uuid()).min(1).max(MAX_BULK).unique().required()
    .messages({ 'array.max': `Change up to ${MAX_BULK} items at a time.` }),
  status: Joi.string().valid(...STATUSES),
  category_id: Joi.string().uuid().allow(null),
  is_featured: Joi.boolean(),
  price_percent: Joi.number().min(-90).max(500).invalid(0)
    .messages({ 'number.min': 'Lower prices by 90% at most.', 'number.max': 'Raise prices by 500% at most.' }),
  price_round_cents: Joi.number().valid(1, 5, 10, 25, 50, 100),
  // Where they are sold; empty is every location.
  available_at_location_ids: Joi.array().items(Joi.string().uuid()).unique().max(MAX_LOCATIONS),
}).or('status', 'category_id', 'is_featured', 'price_percent', 'available_at_location_ids');

/**
 * One change to many items, all or none. What customers book follows its service, as after an edit of one item.
 * @returns {Promise<{ updated: number, prices_kept: number }>}  `prices_kept`: items whose price stayed, because a register
 *   keeps it or because they have none
 */
async function changeItems(businessId, { item_ids: itemIds, ...changes }) {
  const { data, error } = await supabaseAdmin.rpc('update_business_catalog_items', {
    p_business_id: businessId, p_item_ids: itemIds, p_changes: changes,
  });
  if (error) throw error;
  const rows = data || [];
  if (['status', 'price_percent', 'available_at_location_ids'].some((key) => changes[key] !== undefined)) {
    const linked = new Set((await readByIds(rows.map((row) => row.id), (ids) => supabaseAdmin.from('EventType')
      .select('catalog_item_id').in('catalog_item_id', ids))).map((link) => link.catalog_item_id));
    for (const row of rows) if (linked.has(row.id)) await serviceBooking.syncServiceBooking(row);
  }
  return {
    updated: rows.length,
    prices_kept: changes.price_percent === undefined ? 0 : rows.filter((row) => row.price_cents == null || row.external_provider).length,
  };
}

module.exports = {
  listItems, readItem, nextPlace, priceProblem, reorderItems, changeItems, reorderSchema, bulkSchema, MAX_PRICE_CENTS,
};
