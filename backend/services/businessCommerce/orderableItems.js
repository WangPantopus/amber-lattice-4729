'use strict';

/**
 * Which items of a business people can order, for its team: how many can be now, how many could be but aren't, and
 * turning those on. An item typed in by hand starts off ("People can order it for pickup" is its own box), so a business
 * can take orders while nothing on its page can be ordered; the team is told, and nothing turns on without their tap.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const TABLE = 'BusinessCatalogItem';
const ORDERABLE_KINDS = ['product', 'menu_item'];
const MIN_ORDERABLE_CENTS = 50;
// Items one filter may name: their ids travel in the address.
const CHUNK = 100;

/**
 * An item on the page that could be ordered as it is (storefront.js checkItem's own rule) and isn't. Not one whose sizes
 * or colors an import couldn't bring over (catalogImport/autoWire.js): people would order it without saying which, until
 * its choices are added or the owner ticks its own box.
 */
const oneAndOff = (query) => query.eq('status', 'active').not('is_orderable', 'is', true).in('kind', ORDERABLE_KINDS)
  .gte('price_cents', MIN_ORDERABLE_CENTS).or('price_max_cents.is.null,price_max_cents.eq.0');
const couldBe = (query) => oneAndOff(query).or('details->>choices_left_out.is.null,modifiers.neq."[]"');
const needsChoices = (query) => oneAndOff(query).eq('details->>choices_left_out', 'true').eq('modifiers', '[]');

/**
 * @returns {Promise<{ orderable_items: number, items_to_turn_on: number, items_needing_choices: number }|null>} null when they can't be counted, so
 *   nobody is told a number that isn't so
 */
async function counts(businessId) {
  const from = () => supabaseAdmin.from(TABLE).select('id', { count: 'exact', head: true }).eq('business_user_id', businessId);
  try {
    const read = await Promise.all([from().eq('status', 'active').eq('is_orderable', true), couldBe(from()), needsChoices(from())]);
    const failed = read.find((one) => one.error || one.count == null);
    if (failed) throw new Error(failed.error?.message || 'no count');
    const [on, off, choices] = read.map((one) => one.count);
    return { orderable_items: on, items_to_turn_on: off, items_needing_choices: choices };
  } catch (err) {
    logger.warn('businessCommerce.orderable_items_uncounted', { businessId, error: err.message });
    return null;
  }
}

/**
 * Whether a customer never sees the street they pick up at: every open location keeps its address private (a business that
 * works from a home). Null when it couldn't be read.
 */
async function addressPrivate(businessId) {
  const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select(PUBLIC_LOCATION_COLUMNS).eq('business_user_id', businessId).eq('is_active', true);
  if (error) {
    logger.warn('businessCommerce.address_private_unread', { businessId, error: error.message });
    return null;
  }
  return data.length > 0 && data.every((row) => toPublicBusinessLocation(row).address === null);
}

const webBase = () => String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');

/** The address of its public page, which an item's own link starts from: null while it isn't published, undefined when that couldn't be read. */
async function pageUrl(businessId) {
  const [user, profile] = await Promise.all([
    supabaseAdmin.from('User').select('username').eq('id', businessId).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('is_published').eq('business_user_id', businessId).maybeSingle(),
  ]);
  if (user.error || profile.error) return undefined;
  return profile.data?.is_published && user.data?.username ? `${webBase()}/b/${encodeURIComponent(user.data.username)}` : null;
}

/**
 * The settings as the team sees them, with those counts while the business takes orders (only then do they matter),
 * `page_url`, and what its customers meet: `address_private`, and `pay_at_pickup_needs`, what somebody must have confirmed to
 * pay there.
 */
async function withCounts(businessId, view) {
  const { location_words: words, ...settings } = view;
  const [counted, address, page, places] = await Promise.all([view.ordering_enabled ? counts(businessId) : null, addressPrivate(businessId), pageUrl(businessId),
    require('./placeWords').forTeam(businessId, words)]);
  return { ...settings, ...(places ? { location_words: places } : {}), ...counted, ...(address === null ? {} : { address_private: address }), ...(page === undefined ? {} : { page_url: page }),
    pay_at_pickup_needs: require('../accountPhone').ready() ? 'phone_or_home' : 'home' };
}

/**
 * Lets people order these items. One that can't be ordered as it stands by now (hidden, a price range, a service) stays
 * as it is, so asking twice changes nothing more.
 * @returns {Promise<number>} how many were turned on
 */
async function turnOn(businessId, itemIds) {
  let updated = 0;
  for (let i = 0; i < itemIds.length; i += CHUNK) {
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await couldBe(supabaseAdmin.from(TABLE).update({ is_orderable: true, updated_at: new Date().toISOString() })
      .eq('business_user_id', businessId).in('id', itemIds.slice(i, i + CHUNK))).select('id');
    if (error) throw new Error(error.message);
    updated += data.length;
  }
  return updated;
}

// ── Which items the shop brings itself (delivery.js), and which it ships (shipping.js) ─────────

const DELIVERY = 'local_delivery';
const SHIPPING = 'shipping';
/** What a customer is told of how an item can be had. Delivery and shipping aren't offered to anybody yet. */
const publicModes = (modes) => { const shown = (Array.isArray(modes) ? modes : []).filter((mode) => mode !== DELIVERY && mode !== SHIPPING); return shown.length ? shown : ['pickup']; };

/** { brought, orderable }: of the items people can order, how many the shop brings. Null when they can't be counted. */
const brought = (businessId) => countOf(businessId, DELIVERY, 'brought');
/** { shipped, orderable }: the same of what it ships. */
const shipped = (businessId) => countOf(businessId, SHIPPING, 'shipped');
async function countOf(businessId, way, name) {
  const from = () => supabaseAdmin.from(TABLE).select('id', { count: 'exact', head: true }).eq('business_user_id', businessId).eq('status', 'active').eq('is_orderable', true);
  const read = await Promise.all([from().contains('fulfillment_modes', [way]), from()]);
  return read.some((one) => one.error || one.count == null) ? null : { [name]: read[0].count, orderable: read[1].count };
}

/**
 * The shop brings or ships (`way`) these items from now on, or doesn't any more. How else each can be had stays as it is, also when somebody changes that at the
 * same moment, and asking twice changes nothing more. Answers how many changed.
 */
async function setBrought(businessId, itemIds, on, way = DELIVERY) {
  let updated = 0;
  for (let i = 0; i < itemIds.length; i += CHUNK) {
    const ids = itemIds.slice(i, i + CHUNK);
    for (let attempt = 0, left = true; left && attempt < 4; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop
      const { data: rows, error } = await supabaseAdmin.from(TABLE).select('id, fulfillment_modes').eq('business_user_id', businessId).in('id', ids);
      if (error) throw new Error(error.message);
      const groups = new Map();
      for (const row of rows) {
        const now = row.fulfillment_modes || [];
        if (now.includes(way) !== on) groups.set(now.join(), { now, ids: [...(groups.get(now.join())?.ids || []), row.id] });
      }
      left = groups.size > 0;
      for (const { now, ids: same } of groups.values()) {
        const next = on ? [...(now.length ? now : ['pickup']), way] : now.filter((mode) => mode !== way);
        // eslint-disable-next-line no-await-in-loop
        const { data, error: failed } = await supabaseAdmin.from(TABLE).update({ fulfillment_modes: next.length ? next : ['pickup'], updated_at: new Date().toISOString() })
          .eq('business_user_id', businessId).in('id', same).filter('fulfillment_modes', 'eq', `{${now.join()}}`).select('id');
        if (failed) throw new Error(failed.message);
        updated += data.length;
      }
    }
  }
  return updated;
}

const BIG_MAX = 1000000;
/** What one of this item costs to ship besides the shop's fee, or null for nothing of its own. Answers whether the shop has such an item. */
async function setBigItem(businessId, itemId, cents) {
  if (cents !== null && !(Number.isSafeInteger(cents) && cents >= 1 && cents <= BIG_MAX)) {
    throw Object.assign(new Error('A big item can cost $0.01 to $10,000.00 more to ship, or nothing.'), { statusCode: 400, code: 'VALIDATION', field: 'big_item_cents' });
  }
  const { data, error } = await supabaseAdmin.from(TABLE).update({ big_item_cents: cents, updated_at: new Date().toISOString() }).eq('business_user_id', businessId).eq('id', itemId).select('id');
  if (error) throw new Error(error.message);
  return data.length > 0;
}

module.exports = { ORDERABLE_KINDS, MIN_ORDERABLE_CENTS, withCounts, turnOn, publicModes, SHIPPING, brought, shipped, setBrought, setBigItem };
