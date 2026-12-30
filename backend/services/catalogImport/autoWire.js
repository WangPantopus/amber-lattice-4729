'use strict';

/**
 * "Publish all": the reviewed lines become the business's catalog, and each one is made sellable the way it can be.
 *
 *   1. Categories are matched by name or made; items are matched to the ones already there (duplicates.js) and updated
 *      in place, or made. One statement writes them all, so a failure leaves none of them half done, and each new row's
 *      id comes from the job and the line, so sending the same publish again writes the same rows.
 *   2. A product or menu item with one price of at least $1 can be ordered for pickup; a timed service, class or rental
 *      is switched on for online booking (services/scheduling/serviceBooking.js) with the business's own hours; the
 *      rest of its services keep "Ask for a quote".
 *   3. Asked to, ordering is switched on for the business: its own setting, never off from here.
 *   4. Photos are copied to Pantopus storage (imageRehost.js). Those still coming after 20 s are attached when done.
 */

const { createHash } = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { checkBusinessPermission } = require('../../utils/businessPermissions');
const { calculateAndStoreCompleteness } = require('../../utils/businessCompleteness');
const { payoutAccountReady, readByIds } = require('../businessMoney/shared');
const { hidesAddress } = require('../businessLocations');
const { keepSoldOut } = require('../businessCommerce/storefront');
const serviceBooking = require('../scheduling/serviceBooking');
const { schedulingOn } = require('../scheduling/schedulingShared');
const { keepOwn } = require('../businessCommerce/batch');
const { existingItems, matcher } = require('./duplicates');
const { startRehost, imageUrlHash } = require('./imageRehost');
const { canOrder, canBook, missesChoices, modeOf, nameKey } = require('./normalize');

const IMAGE_WAIT_MS = 20_000;
const AT_ONCE = 4;
const DEFAULT_CAP_CENTS = 5000;

/** The same row for the same line of the same import, every time. */
function rowId(kind, jobId, tempId) {
  const hex = createHash('sha256').update(`pantopus:catalog-import:v1:${kind}:${jobId}:${tempId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function inTurns(list, run) {
  const queue = [...list];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await run(next); }));
}

/** The categories the lines use: the business's own by name, the rest made. @returns {Promise<Map<string, string>>} name key → id */
async function settleCategories({ businessId, jobId, categories }) {
  const { data, error } = await supabaseAdmin.from('BusinessCatalogCategory').select('id, name, sort_order')
    .eq('business_user_id', businessId).eq('is_active', true).limit(1000);
  if (error) throw error;
  const ids = new Map();
  for (const row of data) if (!ids.has(nameKey(row.name))) ids.set(nameKey(row.name), row.id);
  const last = Math.max(-1, ...data.map((row) => row.sort_order ?? 0));
  const rows = [];
  for (const category of [...categories].sort((a, b) => a.sort_order - b.sort_order)) {
    const key = nameKey(category.name);
    if (ids.has(key)) continue;
    const id = rowId('category', jobId, category.temp_id);
    ids.set(key, id);
    rows.push({ id, business_user_id: businessId, name: category.name, sort_order: last + 1 + rows.length, is_active: true });
  }
  if (rows.length) {
    const { error: saveError } = await supabaseAdmin.from('BusinessCatalogCategory').upsert(rows, { onConflict: 'id' });
    if (saveError) throw saveError;
  }
  return ids;
}

/**
 * The catalog row for a line: a new one, or the matched item with what the line has. What the import didn't find stays
 * as the item has it; what the owner took out in the review (`cleared`) goes from the item as well.
 */
function rowOf(line, existing, { id, businessId, categoryId, sortOrder, image, orderingOn = false }) {
  const kept = (key, value) => value ?? (line.cleared.has(key) ? null : existing?.[key] ?? null);
  const price = line.price_cents !== null || line.cleared.has('price_cents') || !existing ? line : existing;
  // Only a shop's own feed knows stock; any other import leaves what the business set.
  const stock = line.ref && !existing?.track_inventory ? line.in_stock : existing?.in_stock ?? line.in_stock;
  // A photo taken out of the review goes from the item when it is that photo; one the business put there stays.
  const dropped = line.cleared.has('source_image_url') && existing?.details?.external_image_hash === imageUrlHash(line.image_read);
  const { external_image_hash: hash, choices_left_out: leftOut, ...details } = existing?.details || {};
  const photo = image || (dropped ? { url: null } : { url: existing?.image_url ?? null, hash, file: existing?.image_file_id });
  const row = {
    id,
    business_user_id: businessId,
    category_id: categoryId ?? (line.cleared.has('category_temp_id') ? null : existing?.category_id ?? null),
    name: line.name,
    description: kept('description', line.description),
    kind: line.kind,
    price_cents: price.price_cents,
    price_max_cents: price.price_max_cents,
    price_unit: price.price_unit,
    currency: price === existing ? existing.currency : 'USD',
    duration_minutes: kept('duration_minutes', line.duration_minutes),
    modifiers: line.modifiers.length || line.cleared.has('modifiers') ? keepSoldOut(line.modifiers, existing?.modifiers) : existing?.modifiers || [],
    image_url: photo.url,
    image_file_id: photo.file ?? null,
    // One its owner is hiding stays hidden.
    status: existing?.status === 'draft' ? 'draft' : 'active',
    sort_order: existing?.sort_order ?? sortOrder,
    in_stock: stock,
    fulfillment_modes: existing?.fulfillment_modes?.length ? existing.fulfillment_modes : ['pickup'],
    details: { ...details, ...(line.ref ? { import_ref: line.ref } : {}), ...(photo.hash ? { external_image_hash: photo.hash } : {}) },
    updated_at: new Date().toISOString(),
  };
  if (row.kind === 'donation') Object.assign(row, { price_cents: null, price_max_cents: null });
  // While the business already takes orders, an item its owner keeps off ordering stays off: an import never
  // switches it back on. Before that, nothing has been chosen yet, and what can be ordered is.
  const keptOff = orderingOn && Boolean(existing) && existing.is_orderable !== true;
  // Kept on the item until it has choices, whichever import comes next: nothing later offers to let people order it
  // without its sizes (businessCommerce/orderableItems.js).
  const asked = { ...row, choices_left_out: line.choices_left_out === true || leftOut === true };
  if (missesChoices(asked)) row.details.choices_left_out = true;
  row.is_orderable = canOrder(asked) && line.is_orderable && !keptOff;
  return row;
}

/** Puts a photo that came late on its item, unless someone has given the item another photo meanwhile. */
async function attachLate(businessId, rows, results) {
  for (const row of rows) {
    const image = results.get(row.id);
    if (!image?.url) continue;
    // Its batch as it is by now (services/businessCommerce/batch.js). One that can't be read leaves the other photos be.
    const [own] = await keepOwn(businessId, [row]).catch(() => []);
    if (!own) { logger.warn('Catalog photo not attached', { businessId, itemId: row.id, error: 'item unread' }); continue; }
    let query = supabaseAdmin.from('BusinessCatalogItem')
      .update({ image_url: image.url, image_file_id: null, details: { ...own.details, external_image_hash: image.hash }, updated_at: new Date().toISOString() })
      .eq('id', row.id).eq('business_user_id', businessId);
    query = row.image_url ? query.eq('image_url', row.image_url) : query.is('image_url', null);
    const { error } = await query;
    if (error) logger.warn('Catalog photo not attached', { businessId, itemId: row.id, error: error.message });
  }
}

// Blocks every service alike, so it is said once and the rest aren't tried.
const FOR_ALL = new Set(['HOURS_NEEDED', 'ADDRESS_NEEDED', 'not_allowed', 'LOCATION_INVALID']);

/** Switches the timed services on for online booking. @returns {{ count: number, blocked: object|null }} */
async function bookOnline({ businessId, actorUserId, rows }) {
  if (!rows.length) return { count: 0, blocked: null };
  if (!schedulingOn()) return { count: 0, blocked: { code: 'SCHEDULING_UNAVAILABLE', text: "Online booking isn't available yet.", fix: null } };
  let count = 0;
  let blocked = null;
  const one = async (row) => {
    if (blocked && FOR_ALL.has(blocked.code)) return;
    try {
      await serviceBooking.setServiceBooking({ businessId, itemId: row.id, actorUserId, body: { on: true } });
      count += 1;
    } catch (err) {
      if (!err.safe) logger.warn('Imported service not switched on for booking', { businessId, itemId: row.id, error: err.message });
      blocked ||= err.safe ? { code: err.code, text: err.message, fix: err.fix || null }
        : { code: 'UNAVAILABLE', text: "Some services couldn't be switched on for booking. Open them in your catalog to try again.", fix: null };
    }
  };
  // The first one puts the booking page online; the rest find it there.
  await one(rows[0]);
  await inTurns(rows.slice(1), one);
  return { count, blocked };
}

/** Whether the business takes orders already (its own setting), before this publish changes anything. */
async function takesOrders(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessProfile').select('commerce_settings').eq('business_user_id', businessId).maybeSingle();
  if (error) throw error;
  return data?.commerce_settings?.ordering_enabled === true;
}

/**
 * The business's ordering after this publish, switched on when asked and possible. Its own choices stay: only what
 * ordering needs to work on the first day is filled in.
 */
async function settleOrdering({ businessId, actorUserId, turnOn, orderable, payoutReady }) {
  const read = async () => {
    const { data, error } = await supabaseAdmin.from('BusinessProfile').select('commerce_settings, updated_at').eq('business_user_id', businessId).maybeSingle();
    if (error) throw error;
    return data;
  };
  const answer = (settings, blocked = null) => ({
    enabled: settings.ordering_enabled === true, payAtPickup: settings.pay_at_pickup_enabled !== false, blocked,
  });
  let profile = await read();
  const current = profile?.commerce_settings || {};
  if (!turnOn || !profile || current.ordering_enabled === true) return answer(current);
  if (!orderable) {
    const { count, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id', { count: 'exact', head: true })
      .eq('business_user_id', businessId).eq('status', 'active').eq('is_orderable', true);
    if (error) throw error;
    if (!count) return answer(current, { code: 'NOTHING_ORDERABLE', text: 'Add a product or menu item with a price first, then turn on pickup orders.', fix: null });
  }
  const access = await checkBusinessPermission(businessId, actorUserId, 'catalog.manage', { throwOnError: true });
  if (!access.hasAccess) return answer(current, { code: 'not_allowed', text: 'An owner or admin can turn on pickup orders.', fix: null });
  const { data: places, error: placesError } = await supabaseAdmin.from('BusinessLocation').select('id, location_type')
    .eq('business_user_id', businessId).eq('is_active', true);
  if (placesError) throw placesError;
  if (!places.some((place) => !hidesAddress(place.location_type))) {
    // A home-based business has an address, kept private: nobody is sent there.
    const text = places.length ? "Your address is private, so customers can't pick up there. Add a place they can come to first."
      : 'Add an address customers can pick up from first.';
    return answer(current, { code: 'LOCATION_NEEDED', text, fix: 'location' });
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const before = profile.commerce_settings || {};
    const settings = {
      ...before,
      ordering_enabled: true,
      prepaid_enabled: before.prepaid_enabled ?? true,
      // Without payouts, paying at the counter is the only way to order.
      pay_at_pickup_enabled: payoutReady ? before.pay_at_pickup_enabled ?? true : true,
      pay_at_pickup_cap_cents: before.pay_at_pickup_cap_cents ?? DEFAULT_CAP_CENTS,
    };
    // Someone may be changing these settings right now: written only over what was read.
    const { data, error } = await supabaseAdmin.from('BusinessProfile')
      .update({ commerce_settings: settings, updated_at: new Date().toISOString() })
      .eq('business_user_id', businessId).eq('updated_at', profile.updated_at).select('business_user_id');
    if (error) throw error;
    if (data.length) return answer(settings);
    profile = await read();
    if (!profile || profile.commerce_settings?.ordering_enabled === true) return answer(profile?.commerce_settings || {});
  }
  throw new Error('Ordering settings kept changing');
}

/**
 * @param {{ job: object, businessId: string, actorUserId: string, categories: object[], items: object[], options: object,
 *   onStep?: (sentence: string) => void }} p  `categories`, `items` and `options` are review.readReview's
 * @returns {Promise<object>}  the publish answer (contract §4.6 and addendum I4)
 */
async function publishCatalog({ job, businessId, actorUserId, categories, items, options, onStep = () => {} }) {
  const [existing, payoutReady, orderingOn] = await Promise.all([
    existingItems(businessId), payoutAccountReady(businessId).then(Boolean), takesOrders(businessId),
  ]);
  const mine = new Map(existing.map((row) => [row.id, row]));
  const match = matcher(existing.filter((row) => !items.some((item) => rowId('item', job.id, item.temp_id) === row.id)));
  let skipped = 0;
  const sent = new Set();
  const plan = [];
  for (const line of items) {
    const key = `${nameKey(line.category?.name)}|${nameKey(line.name)}`;
    const id = rowId('item', job.id, line.temp_id);
    // A row this import already made (its answer was lost) is written again as it was: new, not a duplicate.
    const own = mine.get(id) || null;
    const before = own || match({ ...line, category_name: line.category?.name });
    if ((!own && before && (!options.replace || before.external_provider)) || sent.has(key)) { skipped += 1; continue; }
    sent.add(key);
    plan.push({ line, id: before?.id || id, before, created: !before || Boolean(own) });
  }

  onStep('Copying your photos…');
  const wanted = plan.filter(({ line, before }) => line.image && !line.image.hosted
    && !(before?.image_url && before.details?.external_image_hash === imageUrlHash(line.image.url)));
  const copying = startRehost({ businessId, userId: actorUserId, images: wanted.map(({ id, line }) => ({ key: id, url: line.image.url })) });
  const categoryIds = await settleCategories({ businessId, jobId: job.id, categories });
  let timer;
  await Promise.race([copying.done, new Promise((resolve) => { timer = setTimeout(resolve, IMAGE_WAIT_MS); })]);
  clearTimeout(timer);
  const copied = new Map(copying.results);

  onStep('Publishing your items…');
  const last = Math.max(-1, ...existing.map((row) => row.sort_order ?? 0));
  const rows = plan.map(({ line, id, before }, i) => {
    const copy = copied.get(id);
    return rowOf(line, before, {
      id, businessId, categoryId: line.category ? categoryIds.get(nameKey(line.category.name)) : null, sortOrder: last + 1 + i,
      image: line.image?.hosted ? { url: line.image.url } : copy?.url ? copy : null, orderingOn,
    });
  });
  if (rows.length) {
    // The items were read before their photos were copied: a batch offered or taken back since stays as it is.
    const { error } = await supabaseAdmin.from('BusinessCatalogItem').upsert(await keepOwn(businessId, rows), { onConflict: 'id' });
    if (error) throw error;
  }
  // From here on the catalog is live: what follows is reported, never undone.
  const late = wanted.filter(({ id }) => !copied.has(id));
  if (late.length) {
    const lateIds = new Set(late.map(({ id }) => id));
    void copying.done.then((results) => attachLate(businessId, rows.filter((row) => lateIds.has(row.id)), results))
      .catch((err) => logger.warn('Catalog photos not attached', { businessId, error: err.message }));
  }
  await serviceBooking.syncServiceBookings(rows.filter((row, i) => !plan[i].created));
  const booking = await bookOnline({
    businessId, actorUserId, rows: options.autoBook ? rows.filter((row, i) => canBook(row) && plan[i].line.enable_booking) : [],
  });
  const orderable = rows.filter((row) => row.is_orderable).length;
  const ordering = await settleOrdering({ businessId, actorUserId, turnOn: options.order, orderable, payoutReady });
  calculateAndStoreCompleteness(businessId).catch((err) => {
    logger.error('Post-import completeness calculation failed', { businessId, error: err.message });
  });

  const copiedNow = [...copied.values()];
  return {
    created_count: plan.filter((entry) => entry.created).length,
    updated_count: plan.filter((entry) => !entry.created).length,
    images_rehosted_count: copiedNow.filter((image) => image.url).length,
    images_skipped_count: copiedNow.filter((image) => image.skipped).length + items.filter((item) => item.imageRefused).length,
    orderable_count: orderable,
    bookable_count: booking.count,
    ordering_enabled: ordering.enabled,
    payout_ready: payoutReady,
    pay_at_pickup_enabled: ordering.payAtPickup,
    skipped_count: skipped,
    images_pending_count: late.length,
    quote_count: rows.filter((row) => modeOf(row) === 'ask_quote').length,
    booking_blocked: booking.blocked,
    ordering_blocked: ordering.blocked,
  };
}

module.exports = { publishCatalog };
