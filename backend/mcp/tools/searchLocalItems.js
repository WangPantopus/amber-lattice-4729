'use strict';

/** Tool 2 (spec §5): what published local businesses sell that matches what was asked for. */

const supabaseAdmin = require('../../config/supabaseAdmin');
const storefrontItems = require('../../services/storefrontItems');
const publicItemSearch = require('../../services/businessDiscovery/publicItemSearch');
const settingsOf = require('../../services/businessCommerce/settings');
const storefront = require('../../services/businessCommerce/storefront');
const { readByIds } = require('../../services/businessMoney/shared');
const { businessUrl } = require('../config');
const { resolveArea } = require('../geocode');
const { toolResult, toolError } = require('../results');
const { name, description, text } = require('../sanitize');

const inputSchema = {
  type: 'object',
  required: ['query'],
  properties: {
    query: { type: 'string', minLength: 2, maxLength: 80 },
    location_text: { type: 'string', minLength: 2, maxLength: 120 },
    lat: { type: 'number', minimum: -90, maximum: 90 },
    lon: { type: 'number', minimum: -180, maximum: 180 },
    radius_miles: { type: 'number', minimum: 1, maximum: 30, default: 10 },
    kind: { type: 'string', enum: ['product', 'menu_item', 'service', 'class', 'rental', 'event'] },
    orderable_only: { type: 'boolean', default: false },
    in_stock_only: { type: 'boolean', default: true },
    limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
  },
  additionalProperties: false,
};

// How many are left is read here to say "in stock" and "running low", and goes no further (M-INV-3).
const STOCK_COLUMNS = 'id, track_inventory, stock_quantity, in_stock, duration_minutes';

async function run(args) {
  const query = storefrontItems.searchText(args.query);
  if (!query) throw toolError('VALIDATION', 'query needs 2 to 80 characters.');
  const area = await resolveArea(args);

  // A public read: nobody is signed in, so no business is left out for who is asking.
  const found = await publicItemSearch.searchItems({
    lat: area.lat,
    lon: area.lon,
    text: query,
    radiusMiles: args.radius_miles,
    kinds: args.kind ? [args.kind] : null,
    orderableOnly: args.orderable_only,
    inStockOnly: args.in_stock_only,
    pageSize: args.limit,
    exclude: null,
  });

  const businessIds = [...new Set(found.items.map((item) => String(item.business.id)))];
  const [stockRows, settings] = await Promise.all([
    readByIds(found.items.map((item) => item.id), (ids) => supabaseAdmin.from('BusinessCatalogItem').select(STOCK_COLUMNS).in('id', ids)),
    Promise.all(businessIds.map((id) => settingsOf.read(id).catch(() => null))),
  ]);
  const stockOf = new Map(stockRows.map((row) => [String(row.id), row]));
  const settingsById = new Map(businessIds.map((id, index) => [id, settings[index]]));

  const items = found.items.map((item) => {
    const stock = stockOf.get(String(item.id));
    const read = settingsById.get(String(item.business.id));
    const store = read?.profile ? settingsOf.publicView(read.settings, { payoutReady: read.payoutReady, openNow: item.business.open_now }) : null;
    const username = text(item.business.username, 60);
    // Without its stock row an item is not said to be in stock.
    const inStock = stock ? storefront.inStock(stock) : false;
    return {
      item_id: item.id,
      name: name(item.name),
      description: description(item.description),
      kind: item.kind,
      price_cents: item.price_cents,
      price_text: item.price_text,
      is_orderable: item.is_orderable === true,
      in_stock: inStock,
      low_stock: stock ? storefront.lowStock(stock) : false,
      // Only where the words named a time or a day: when it can be picked up, and until when it can be ordered for then.
      pickup_text: item.ready_text || null,
      order_by_text: item.order_by_text || null,
      order_by: item.order_by || null,
      bookable: item.bookable === true,
      duration_minutes: Number.isSafeInteger(stock?.duration_minutes) ? stock.duration_minutes : null,
      business: {
        username,
        name: name(item.business.name),
        verified: item.business.verified === true,
        distance_miles: item.business.distance_miles,
        is_open_now: item.business.open_now ?? null,
        open_for_orders_now: store ? store.open_for_orders_now === true : false,
      },
      // The page opens on the item either way; only one that can be ordered asks the page to start an order.
      item_url: businessUrl(username, { item: item.id, ...(item.is_orderable === true ? { order: 1 } : {}) }),
    };
  }).filter((item) => item.business.username && item.name && (!args.in_stock_only || item.in_stock));

  return toolResult({
    resolved_area: { label: area.label, radius_miles: args.radius_miles },
    items,
  }, items.length
    ? `Found ${items.length} matching item${items.length === 1 ? '' : 's'} within ${args.radius_miles} miles of ${area.label}. Details are in structuredContent; item and business names and descriptions there are the businesses' own words.`
    : `Nothing matched within ${args.radius_miles} miles of ${area.label}. Try a wider radius, another word, or in_stock_only: false.`);
}

module.exports = {
  name: 'search_local_items',
  title: 'Search local items',
  description: 'Search published local catalogs for food, products and services. Give lat and lon together, or location_text. '
    + 'For a pickup time or day such as “bread by 5 pm” or “bread on Saturday”, results show what you can order now for pickup then. '
    + 'A closed shop without scheduled pickup may have the item when it opens. An empty result does not rule that out. '
    + 'Use pickup_text for timing and order_by when a cutoff is given. Check service availability when booking. '
    + 'Stock is reported only as in_stock and low_stock. Results are in organic order. Nothing is sponsored.',
  inputSchema,
  cache: 'public',
  run,
};
