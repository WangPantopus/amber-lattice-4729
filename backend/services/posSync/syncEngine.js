'use strict';

/**
 * Puts a provider's catalog into the business's own (Wave D, pillar 3). One engine for Square, Shopify and Stripe
 * Products: each provider hands in the same plain snapshot and this writes "BusinessCatalogCategory" and
 * "BusinessCatalogItem".
 *
 * A snapshot is
 *   { full, knows: { modifiers, stock }, categories: [{ external_id, name }],
 *     items: [{ external_id, external_variation_id, name, description, kind, price_cents, category_external_id,
 *               image_url, modifiers, track_inventory, stock_quantity, in_stock, external_version }],
 *     removed: [{ external_id, external_variation_id }] }
 * `full` means "this is everything": an item of this provider that is not in it was removed there. A partial snapshot
 * (a webhook's changes) removes only what `removed` names; `external_variation_id: undefined` there means every
 * variation of that item.
 *
 * `knows` says what the provider has no answer for (Stripe: neither options nor stock); left out, it knows both.
 *
 * Rules:
 *  - An item is matched by (business, provider, external_id, external_variation_id), so running it twice changes nothing.
 *  - The provider owns name, description (when it has one), price, modifiers and stock (when it knows them), category (when
 *    it names one) and the photo. Pantopus owns is_featured, tags, sort_order and whether the item can be ordered: those are set once, when the item first
 *    arrives, and never touched again. So a Moment's chip, a coupon's target or an owner's choice survives every sync.
 *  - An item removed at the provider is archived and marked out of stock, never deleted: past orders keep their lines.
 *    One this engine archived comes back if the provider lists it again; one the owner archived stays archived.
 *  - sync_catalog off: nothing is created, renamed, repriced or archived; only stock moves. sync_inventory off: stock
 *    is set when an item first arrives and left alone after.
 *  - A register never hears by itself what was sold here (an order handed to it carries no item of its own), so its count is of the shelf: what customers
 *    have ordered here and not picked up yet is taken off it. Once it is handed over, the register's count is the shop's to keep right.
 *  - A provider's photo is copied into Pantopus's own storage (never linked to), and only when its address changed
 *    (its hash is kept in details.external_image_hash).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { clip } = require('./shared');
const { keepSoldOut } = require('../businessCommerce/storefront');
const { saveRegisterOptions, saveUnchanged } = require('../businessCommerce/itemSaves');
const { syncServiceBookings } = require('../scheduling/serviceBooking');
const { batchOf, ownDetails } = require('../businessCommerce/batch');

const KINDS = new Set(['service', 'product', 'menu_item', 'class', 'rental', 'membership', 'event', 'other']);
const ORDERABLE_KINDS = new Set(['product', 'menu_item']);
const MAX_ITEMS = 2000;
const MAX_GROUPS = 8;
const MAX_OPTIONS = 20;
const MAX_PHOTOS_A_RUN = 50;
const PAGE = 1000;
// Orders whose pieces are still at the shop; one that is being paid holds its pieces too.
const OPEN_ORDERS = ['pending_payment', 'placed', 'accepted', 'preparing', 'ready'];
const COUNT_TRIES = 4;
// Item writes of one sync that go to the database at a time: a menu repriced at the provider is a write for every item.
const WRITES_AT_ONCE = 8;
const ITEM_COLUMNS = 'id, category_id, name, description, kind, price_cents, price_max_cents, status, image_url, modifiers, track_inventory, '
  + 'stock_quantity, in_stock, external_id, external_variation_id, external_version, details';

const keyOf = (externalId, variationId) => `${externalId}\u0000${variationId || ''}`;
// Equal as JSON whatever order the keys come back in (the database does not keep it).
const ordered = (value) => (Array.isArray(value) ? value.map(ordered)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value);
const same = (a, b) => JSON.stringify(ordered(a ?? null)) === JSON.stringify(ordered(b ?? null));

/** The provider's option groups in the catalog's own shape, cut to what an item may hold. */
function cleanModifiers(groups) {
  const out = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    const options = [];
    for (const option of Array.isArray(group?.options) ? group.options : []) {
      const name = clip(option?.name, 80);
      const delta = Number(option?.price_delta_cents);
      if (!name || !option?.id) continue;
      options.push({
        id: String(option.id).slice(0, 80), name,
        price_delta_cents: Number.isInteger(delta) && delta >= 0 && delta <= 1000000 ? delta : 0,
        external_id: option.external_id ? String(option.external_id).slice(0, 120) : null,
      });
      if (options.length === MAX_OPTIONS) break;
    }
    const name = clip(group?.name, 80);
    if (!name || !group?.id || !options.length) continue;
    const max = Number(group.max_select);
    out.push({
      id: String(group.id).slice(0, 80), name, required: group.required === true,
      max_select: Number.isInteger(max) && max >= 1 ? Math.min(max, options.length) : 1,
      options,
    });
    if (out.length === MAX_GROUPS) break;
  }
  return out;
}

/** One snapshot item as the columns a provider owns; null when it has no usable name or id. */
function cleanItem(raw) {
  const name = clip(raw?.name, 200);
  if (!name || !raw?.external_id) return null;
  const price = raw.price_cents == null ? null : Number(raw.price_cents);
  const quantity = raw.stock_quantity == null ? null : Math.max(0, Math.trunc(Number(raw.stock_quantity)));
  const tracked = raw.track_inventory === true && Number.isFinite(quantity);
  return {
    external_id: String(raw.external_id).slice(0, 200),
    external_variation_id: raw.external_variation_id ? String(raw.external_variation_id).slice(0, 200) : null,
    name,
    description: clip(raw.description, 2000),
    kind: KINDS.has(raw.kind) ? raw.kind : 'product',
    price_cents: Number.isInteger(price) && price >= 0 ? price : null,
    category_external_id: raw.category_external_id ? String(raw.category_external_id).slice(0, 200) : null,
    image_url: typeof raw.image_url === 'string' && /^https:\/\//i.test(raw.image_url) ? raw.image_url.slice(0, 2000) : null,
    modifiers: cleanModifiers(raw.modifiers),
    track_inventory: tracked,
    stock_quantity: tracked ? quantity : null,
    // A tracked item with none left is out of stock whatever the provider's flag says.
    in_stock: raw.in_stock !== false && !(tracked && quantity === 0),
    external_version: raw.external_version != null ? String(raw.external_version).slice(0, 120) : null,
  };
}

/** Runs `run` for each of `list`, a few at a time. The first failure is thrown once those under way have ended. */
async function inTurns(list, run) {
  const queue = [...list];
  let failed = null;
  await Promise.all(Array.from({ length: WRITES_AT_ONCE }, async () => {
    while (queue.length && !failed) {
      try { await run(queue.shift()); } catch (err) { failed ||= err; }
    }
  }));
  if (failed) throw failed;
}

async function readAll(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

/**
 * Copies providers' photos into Pantopus's own storage, all at once (the importer's copier: guarded fetch, real image
 * bytes only, our own WebP). `wanted` is [{ key, url }]; answers key → { url, hash } for those that were copied. A photo
 * that can't be copied is left out, and its item keeps the photo it had: `failed` gets its key. Never throws.
 */
async function copyPhotos(businessUserId, wanted, failed) {
  const copied = new Map();
  if (!wanted.length) return copied;
  try {
    // eslint-disable-next-line global-require
    const { rehostImages } = require('../catalogImport/imageRehost');
    const results = await rehostImages({ businessId: businessUserId, userId: businessUserId, images: wanted.slice(0, MAX_PHOTOS_A_RUN) });
    const skipped = {};
    for (const [key, result] of results) {
      if (result?.url) copied.set(key, { url: result.url, hash: result.hash || hashOf(wanted.find((w) => w.key === key)?.url) });
      else {
        failed.add(key);
        skipped[result?.skipped || 'unknown'] = (skipped[result?.skipped || 'unknown'] || 0) + 1;
      }
    }
    // Why photos were left out (robots, too large, not a picture, storage): counts only, never an address.
    if (Object.keys(skipped).length) logger.warn('posSync.photos_skipped', { businessUserId, copied: copied.size, skipped });
  } catch (err) {
    logger.warn('posSync.photos_not_copied', { businessUserId, error: err.code || err.message });
  }
  return copied;
}

/** What details.external_image_hash keeps for a photo's address (the importer's own hash, so the two agree). */
function hashOf(url) {
  // eslint-disable-next-line global-require
  return require('../catalogImport/imageRehost').imageUrlHash(url);
}

/** How many of each item customers have ordered here and not picked up yet: item id → pieces. */
async function heldPieces(itemIds) {
  const held = new Map();
  for (let i = 0; i < itemIds.length; i += 100) {
    const ids = itemIds.slice(i, i + 100);
    const lines = await readAll(() => supabaseAdmin.from('BusinessOrderItem').select('id, catalog_item_id, quantity, order:order_id!inner(status)')
      .in('catalog_item_id', ids).eq('stock_decremented', true).in('order.status', OPEN_ORDERS).order('id'));
    for (const line of lines) held.set(line.catalog_item_id, (held.get(line.catalog_item_id) || 0) + line.quantity);
  }
  return held;
}

/** What writeCount answers for a count that was taken no later than the item's last reading. */
const LATE = 'late';

/**
 * Writes the register's count of one item, less what is held for customers here. An order placed or cancelled in the same moment changes the item: then it
 * is worked out again, so that no piece is sold twice. Answers whether anything changed.
 */
async function writeCount(itemId, { counted, inStock, now, extra = {}, countedAt }) {
  for (let attempt = 0; attempt < COUNT_TRIES; attempt += 1) {
    const { data: row, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, track_inventory, stock_quantity, in_stock, updated_at, last_synced_at').eq('id', itemId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return false;
    if (countedAt !== undefined && row.last_synced_at && !(Date.parse(countedAt) > Date.parse(row.last_synced_at))) return LATE;
    const left = Math.max(0, counted - ((await heldPieces([itemId])).get(itemId) || 0));
    const next = { track_inventory: true, stock_quantity: left, in_stock: inStock && left > 0 };
    if (Object.keys(next).every((key) => row[key] === next[key])) {
      // The same count, said again now.
      if (extra.last_synced_at) {
        const { error: stampError } = await supabaseAdmin.from('BusinessCatalogItem').update({ last_synced_at: extra.last_synced_at }).eq('id', itemId);
        if (stampError) throw new Error(stampError.message);
      }
      return false;
    }
    const { data: saved, error: writeError } = await supabaseAdmin.from('BusinessCatalogItem').update({ ...next, ...extra, updated_at: now })
      .eq('id', itemId).eq('updated_at', row.updated_at).select('id');
    if (writeError) throw new Error(writeError.message);
    if (saved?.length) return true;
  }
  // Left as it is: the next notice or sync says it again.
  logger.warn('posSync.count_kept', { itemId });
  return false;
}

/** Makes sure each named category exists for this business; answers external id → category id. */
async function syncCategories(businessUserId, provider, categories, mayWrite) {
  const existing = await readAll(() => supabaseAdmin.from('BusinessCatalogCategory')
    .select('id, name, external_id, is_active').eq('business_user_id', businessUserId).eq('external_provider', provider).order('id'));
  const byExternal = new Map(existing.map((row) => [row.external_id, row]));
  if (!mayWrite) return new Map(existing.filter((row) => row.is_active).map((row) => [row.external_id, row.id]));
  const wanted = new Map();
  for (const category of categories || []) {
    const name = clip(category?.name, 120);
    if (name && category?.external_id) wanted.set(String(category.external_id).slice(0, 200), name);
  }
  let fresh = [...wanted].filter(([externalId]) => !byExternal.has(externalId));
  // A category the business already has under the same name (its own, an import's, another provider's) is used as it
  // is, not made a second time. It stays the business's: nothing of the provider's is written on it.
  const reused = new Map();
  if (fresh.length) {
    const own = await readAll(() => supabaseAdmin.from('BusinessCatalogCategory').select('id, name, external_provider')
      .eq('business_user_id', businessUserId).eq('is_active', true).order('sort_order').order('id'));
    const byName = new Map();
    for (const row of own) {
      const key = String(row.name || '').trim().toLowerCase();
      if (row.external_provider !== provider && key && !byName.has(key)) byName.set(key, row.id);
    }
    for (const [externalId, name] of fresh) {
      const id = byName.get(name.trim().toLowerCase());
      if (id) reused.set(externalId, id);
    }
    fresh = fresh.filter(([externalId]) => !reused.has(externalId));
  }
  for (const [index, [externalId, name]] of fresh.entries()) {
    const { data, error } = await supabaseAdmin.from('BusinessCatalogCategory')
      .insert({ business_user_id: businessUserId, name, external_provider: provider, external_id: externalId, sort_order: existing.length + index })
      .select('id, name, external_id, is_active').maybeSingle();
    if (error && error.code !== '23505') throw new Error(error.message);
    if (data) {
      byExternal.set(externalId, data);
      continue;
    }
    // Another run made it at the same moment: read it, don't make it twice.
    const { data: again, error: readError } = await supabaseAdmin.from('BusinessCatalogCategory').select('id, name, external_id, is_active')
      .eq('business_user_id', businessUserId).eq('external_provider', provider).eq('external_id', externalId).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (again) byExternal.set(externalId, again);
  }
  for (const [externalId, name] of wanted) {
    const row = byExternal.get(externalId);
    if (row && row.name !== name) {
      const { error } = await supabaseAdmin.from('BusinessCatalogCategory').update({ name, updated_at: new Date().toISOString() }).eq('id', row.id);
      if (error) throw new Error(error.message);
    }
  }
  return new Map([...[...byExternal].filter(([, row]) => row.is_active !== false).map(([externalId, row]) => [externalId, row.id]), ...reused]);
}

/** Brings the online booking of these items, for those that have one, in line with their name, price and status. */
async function followBookings(itemIds) {
  for (let i = 0; i < itemIds.length; i += 100) {
    const ids = itemIds.slice(i, i + 100);
    const { data: links, error } = await supabaseAdmin.from('EventType').select('catalog_item_id').in('catalog_item_id', ids);
    if (error) throw new Error(error.message);
    if (!links?.length) continue;
    const { data: items, error: itemsError } = await supabaseAdmin.from('BusinessCatalogItem').select('*')
      .in('id', [...new Set(links.map((link) => link.catalog_item_id))]);
    if (itemsError) throw new Error(itemsError.message);
    await syncServiceBookings(items || []);
  }
}

/**
 * Writes one snapshot. `settings` is the connection's { sync_catalog, sync_inventory }.
 * Answers { created_count, updated_count, archived_count, synced_items_count, cut_off }; `cut_off`: it had more items than one
 * sync writes.
 */
async function applySnapshot({ businessUserId, provider, snapshot, settings = {} }) {
  const syncCatalog = settings.sync_catalog !== false;
  const syncInventory = settings.sync_inventory !== false;
  const knows = { modifiers: true, stock: true, ...snapshot.knows };
  // A register at one of several places: what it brings is sold there alone (registerPlace.js, which also moves what is here already).
  const soldAt = settings.place ? { available_at_location_ids: [settings.place] } : {};
  const now = new Date().toISOString();
  const incoming = new Map();
  // More items than one run writes: what was cut off is not "removed at the provider".
  const everything = snapshot.full === true && (snapshot.items || []).length <= MAX_ITEMS;
  for (const raw of (snapshot.items || []).slice(0, MAX_ITEMS)) {
    const item = cleanItem(raw);
    if (item) incoming.set(keyOf(item.external_id, item.external_variation_id), item);
  }

  const [categoryIds, existing] = await Promise.all([
    syncCategories(businessUserId, provider, snapshot.categories, syncCatalog),
    readAll(() => supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS)
      .eq('business_user_id', businessUserId).eq('external_provider', provider).order('id')),
  ]);
  const have = new Map(existing.map((row) => [keyOf(row.external_id, row.external_variation_id), row]));
  let created = 0;
  let updated = 0;
  let archived = 0;
  const adopted = new Set();

  // New items, in the provider's order after what the catalog already holds.
  const fresh = syncCatalog ? [...incoming.values()].filter((item) => !have.has(keyOf(item.external_id, item.external_variation_id))) : [];
  // An item the business already has under the same name and with no provider behind it (typed in, imported, or kept
  // from an earlier connection) is taken over instead of made twice. Only when exactly one such item has that name, and never one that is
  // offered as a batch (businessCommerce/batch.js): its count is that batch's own.
  if (fresh.length) {
    const own = await readAll(() => supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS)
      .eq('business_user_id', businessUserId).is('external_provider', null).neq('status', 'archived').order('id'));
    const byName = new Map();
    for (const row of own.filter((one) => !batchOf(one))) {
      const key = String(row.name || '').trim().toLowerCase();
      byName.set(key, byName.has(key) ? null : row);
    }
    for (const item of [...fresh]) {
      const key = item.name.trim().toLowerCase();
      const row = byName.get(key);
      if (!row) continue;
      byName.set(key, null);
      adopted.add(row.id);
      updated += 1;
      // The register counts it from here on: what each size had by hand goes, or it would be back, long out of date, once the register is disconnected.
      const { stock_split: bySize, ...rest } = row.details || {};
      const kept = bySize && knows.stock ? { details: rest } : {};
      const { error } = await supabaseAdmin.from('BusinessCatalogItem').update({
        external_provider: provider, external_id: item.external_id, external_variation_id: item.external_variation_id, ...soldAt, ...kept, updated_at: now,
      }).eq('id', row.id).is('external_provider', null);
      if (error) throw new Error(error.message);
      // From here it is an item this provider owns: the pass below brings its price, stock and the rest in line.
      have.set(keyOf(item.external_id, item.external_variation_id), { ...row, ...kept, external_id: item.external_id, external_variation_id: item.external_variation_id });
      fresh.splice(fresh.indexOf(item), 1);
    }
  }
  // Photos: a new item's, and one whose address changed since it was last copied. All copied together, before any write. A
  // run copies only so many, so those that couldn't be copied last time come after the rest.
  const failedPhotos = new Set();
  const triedBefore = ({ key, url }) => have.get(key)?.details?.external_image_failed === hashOf(url);
  const wantedPhotos = !syncCatalog ? [] : [...incoming].filter(([key, item]) => {
    if (!item.image_url) return false;
    const row = have.get(key);
    return !row || row.details?.external_image_hash !== hashOf(item.image_url);
  }).map(([key, item]) => ({ key, url: item.image_url }));
  const photos = await copyPhotos(businessUserId, [...wantedPhotos.filter((w) => !triedBefore(w)), ...wantedPhotos.filter(triedBefore)], failedPhotos);
  if (fresh.length) {
    const { data: last, error: lastError } = await supabaseAdmin.from('BusinessCatalogItem').select('sort_order')
      .eq('business_user_id', businessUserId).order('sort_order', { ascending: false }).limit(1);
    if (lastError) throw new Error(lastError.message);
    let order = Number(last?.[0]?.sort_order) || 0;
    const rows = [];
    for (const item of fresh) {
      const photo = photos.get(keyOf(item.external_id, item.external_variation_id));
      const imageUrl = photo?.url || null;
      order += 1;
      rows.push({
        business_user_id: businessUserId,
        category_id: categoryIds.get(item.category_external_id) || null,
        name: item.name, description: item.description, kind: item.kind, price_cents: item.price_cents, currency: 'USD',
        status: 'active', sort_order: order, image_url: imageUrl,
        // Set once, here: something sold over a counter at a fixed price can be ordered for pickup.
        is_orderable: ORDERABLE_KINDS.has(item.kind) && Number.isInteger(item.price_cents) && item.price_cents >= 100,
        fulfillment_modes: ['pickup'], ...soldAt,
        modifiers: item.modifiers, track_inventory: item.track_inventory, stock_quantity: item.stock_quantity, in_stock: item.in_stock,
        external_provider: provider, external_id: item.external_id, external_variation_id: item.external_variation_id,
        external_version: item.external_version, last_synced_at: now,
        details: photo ? { external_image_hash: photo.hash }
          : failedPhotos.has(keyOf(item.external_id, item.external_variation_id)) ? { external_image_failed: hashOf(item.image_url) } : {},
      });
    }
    for (let i = 0; i < rows.length; i += 200) {
      const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').insert(rows.slice(i, i + 200)).select('id');
      if (error) throw new Error(error.message);
      created += (data || []).length;
    }
  }

  const changedIds = [];
  // Read now, after the photos: orders may have come in meanwhile.
  const countedIds = !knows.stock ? [] : [...incoming].filter(([key, item]) => item.track_inventory && have.has(key)).map(([key]) => have.get(key).id);
  const held = await heldPieces(countedIds);
  const counts = new Map();
  for (let i = 0; i < countedIds.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id, track_inventory, stock_quantity, in_stock').in('id', countedIds.slice(i, i + 100));
    if (error) throw new Error(error.message);
    for (const one of data || []) counts.set(one.id, one);
  }
  // Items already here: only what the provider owns, and only when it differs.
  await inTurns([...incoming], async ([key, item]) => {
    const row = have.get(key);
    if (!row) return;
    const change = {};
    const details = { ...(row.details || {}) };
    let detailsChanged = false;
    if (syncCatalog) {
      if (row.name !== item.name) change.name = item.name;
      // Nothing written there says nothing about what the business wrote here.
      if (item.description && row.description !== item.description) change.description = item.description;
      if (row.price_cents !== item.price_cents) change.price_cents = item.price_cents;
      // The provider's price is one amount: a range from before it was connected goes.
      if (row.price_max_cents != null) change.price_max_cents = null;
      const categoryId = categoryIds.get(item.category_external_id);
      if (categoryId && row.category_id !== categoryId) change.category_id = categoryId;
      if (row.status === 'archived' && details.archived_by_sync === true) {
        change.status = 'active';
        delete details.archived_by_sync;
        detailsChanged = true;
      }
      const photo = photos.get(key);
      if (photo) {
        change.image_url = photo.url;
        details.external_image_hash = photo.hash;
        delete details.external_image_failed;
        detailsChanged = true;
      } else if (failedPhotos.has(key) && details.external_image_failed !== hashOf(item.image_url)) {
        details.external_image_failed = hashOf(item.image_url);
        detailsChanged = true;
      }
      if ((row.external_version || null) !== item.external_version) change.external_version = item.external_version;
    }
    const comesBack = change.status === 'active';
    let count = null;
    if (!knows.stock) {
      // Archived here, it was taken out of stock: back, it is as its own count says.
      if (comesBack) change.in_stock = !(row.track_inventory && row.stock_quantity === 0);
    } else if (item.track_inventory && (syncInventory || comesBack)) {
      // Never back in stock while it stays archived.
      const inStock = item.in_stock && (row.status !== 'archived' || comesBack);
      const one = counts.get(row.id) || row;
      const left = Math.max(0, item.stock_quantity - (held.get(row.id) || 0));
      if (one.track_inventory !== true || one.stock_quantity !== left || one.in_stock !== (inStock && left > 0)) count = { counted: item.stock_quantity, inStock, now };
    } else if (syncInventory || comesBack) {
      if (row.track_inventory !== item.track_inventory) change.track_inventory = item.track_inventory;
      if ((row.stock_quantity ?? null) !== item.stock_quantity) change.stock_quantity = item.stock_quantity;
      // Never back in stock while it stays archived.
      const inStock = item.in_stock && (row.status !== 'archived' || comesBack);
      if (row.in_stock !== inStock) change.in_stock = inStock;
    }
    if (detailsChanged) change.details = details;
    const changes = Object.keys(change).length > 0;
    if (changes) {
      // The row was read before the photos were copied. What an order took of a size since then is in `details`, and stays as it is by now.
      const { error } = change.details ? await saveUnchanged({ businessUserId, itemId: row.id, columns: 'details', select: 'id',
        write: (latest) => ({ ...change, details: ownDetails(details, latest.details) }) })
        : await supabaseAdmin.from('BusinessCatalogItem').update({ ...change, updated_at: now }).eq('id', row.id);
      if (error) throw new Error(error.message);
    }
    const moved = count ? await writeCount(row.id, count) : false;
    // "Sold out" on one size is the shop's own word: the register doesn't tell it, so it stays, also one said while this runs.
    const chosen = syncCatalog && knows.modifiers && !same(row.modifiers, keepSoldOut(item.modifiers, row.modifiers)) && await saveRegisterOptions(businessUserId, row.id, item.modifiers, same);
    if (!changes && !moved && !chosen) return;
    if (['name', 'description', 'price_cents', 'price_max_cents', 'status'].some((key) => change[key] !== undefined)) changedIds.push(row.id);
    if (!adopted.has(row.id)) updated += 1;
  });
  // Every live item of this provider was looked at just now (one write for all of them, changed or not).
  if (everything && have.size) {
    const { error } = await supabaseAdmin.from('BusinessCatalogItem').update({ last_synced_at: now })
      .eq('business_user_id', businessUserId).eq('external_provider', provider).neq('status', 'archived');
    if (error) throw new Error(error.message);
  }
  // Of a part of it (some items, or the first of very many): only those were looked at. A count nobody renews is called old (storefront.oldCount).
  if (!everything && knows.stock) {
    const seen = [...incoming.keys()].filter((key) => have.has(key)).map((key) => have.get(key).id);
    for (let i = 0; i < seen.length; i += 100) {
      const { error } = await supabaseAdmin.from('BusinessCatalogItem').update({ last_synced_at: now }).in('id', seen.slice(i, i + 100)).neq('status', 'archived');
      if (error) throw new Error(error.message);
    }
  }

  // Removed at the provider: archived here.
  if (syncCatalog) {
    const gone = [];
    if (everything) {
      for (const [key, row] of have) if (!incoming.has(key) && row.status !== 'archived') gone.push(row);
    }
    for (const removed of snapshot.removed || []) {
      if (!removed?.external_id) continue;
      for (const row of existing) {
        const hit = row.external_id === String(removed.external_id)
          && (removed.external_variation_id === undefined || (row.external_variation_id || null) === (removed.external_variation_id || null));
        if (hit && row.status !== 'archived' && !gone.includes(row) && !incoming.has(keyOf(row.external_id, row.external_variation_id))) gone.push(row);
      }
    }
    await inTurns(gone, async (row) => {
      // `row` was read a while ago: what the shop said in its details since then stays.
      const { error } = await saveUnchanged({ businessUserId, itemId: row.id, columns: 'details', select: 'id',
        write: (latest) => ({ status: 'archived', in_stock: false, details: { ...latest.details, archived_by_sync: true }, last_synced_at: now }) });
      if (error) throw new Error(error.message);
      changedIds.push(row.id);
      archived += 1;
    });
  }
  // What customers book follows its service. A sync of everything looks at all of them, so one that failed here is put right.
  await followBookings(everything ? existing.map((row) => row.id) : changedIds);

  return { cut_off: (snapshot.items || []).length > MAX_ITEMS, created_count: created, updated_count: updated, archived_count: archived, synced_items_count: await syncedCount(businessUserId, provider) };
}

/**
 * Stock alone, from a provider's stock notice: [{ external_id?, external_variation_id?, in_stock, stock_quantity? }].
 * A change names the item by either id (Square's notice knows only the variation). Answers how many items moved.
 * `askNow`: for a provider whose notice carries the count itself. Notices come twice and out of order: one that isn't surely newer
 * (`counted_at`) than the item's last reading is not believed, and askNow(those changes) says what the provider has now.
 */
async function applyStock({ businessUserId, provider, changes, askNow = null }) {
  let moved = 0;
  const late = new Set();
  const now = new Date().toISOString();
  for (const change of changes || []) {
    if (!change || (!change.external_id && !change.external_variation_id)) continue;
    let query = supabaseAdmin.from('BusinessCatalogItem').select('id, status, in_stock, stock_quantity, track_inventory')
      .eq('business_user_id', businessUserId).eq('external_provider', provider);
    if (change.external_id) query = query.eq('external_id', String(change.external_id));
    if (change.external_variation_id) query = query.eq('external_variation_id', String(change.external_variation_id));
    const { data: rows, error } = await query.limit(50);
    if (error) throw new Error(error.message);
    for (const row of rows || []) {
      const quantity = change.stock_quantity == null ? null : Math.max(0, Math.trunc(Number(change.stock_quantity)));
      const tracked = Number.isFinite(quantity);
      if (tracked) {
        const inStock = change.in_stock !== false && row.status !== 'archived';
        const wrote = await writeCount(row.id, { counted: quantity, inStock, now, extra: { last_synced_at: now }, ...(askNow ? { countedAt: change.counted_at || null } : {}) });
        if (wrote === LATE) late.add(change);
        else if (wrote) moved += 1;
        continue;
      }
      const inStock = change.in_stock !== false && row.status !== 'archived';
      if (row.in_stock === inStock) continue;
      const { error: writeError } = await supabaseAdmin.from('BusinessCatalogItem').update({ in_stock: inStock, last_synced_at: now, updated_at: now }).eq('id', row.id);
      if (writeError) throw new Error(writeError.message);
      moved += 1;
    }
  }
  if (late.size) moved += await applyStock({ businessUserId, provider, changes: await askNow([...late]) });
  return moved;
}

/** How many of the business's live items came from this provider. */
async function syncedCount(businessUserId, provider) {
  const { count, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id', { count: 'exact', head: true })
    .eq('business_user_id', businessUserId).eq('external_provider', provider).neq('status', 'archived');
  if (error) throw new Error(error.message);
  return count || 0;
}

/**
 * On disconnect. keepItems: the items stay and become the business's own to edit (their provider ids are cleared, so a
 * later connection starts clean). Otherwise the provider's live items are archived, and their ids cleared too.
 */
async function detachItems({ businessUserId, provider, keepItems = true }) {
  const now = new Date().toISOString();
  const cleared = { external_provider: null, external_id: null, external_variation_id: null, external_version: null, updated_at: now };
  if (!keepItems) {
    const { error } = await supabaseAdmin.from('BusinessCatalogItem').update({ ...cleared, status: 'archived', in_stock: false })
      .eq('business_user_id', businessUserId).eq('external_provider', provider).neq('status', 'archived');
    if (error) throw new Error(error.message);
  }
  const { error: itemError } = await supabaseAdmin.from('BusinessCatalogItem').update(cleared)
    .eq('business_user_id', businessUserId).eq('external_provider', provider);
  if (itemError) throw new Error(itemError.message);
  const { error: categoryError } = await supabaseAdmin.from('BusinessCatalogCategory')
    .update({ external_provider: null, external_id: null, updated_at: now }).eq('business_user_id', businessUserId).eq('external_provider', provider);
  if (categoryError) throw new Error(categoryError.message);
}

module.exports = { applySnapshot, applyStock, syncedCount, detachItems, followBookings, cleanItem, cleanModifiers };
