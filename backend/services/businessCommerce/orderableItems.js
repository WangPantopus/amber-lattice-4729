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

/** An item on the page that could be ordered as it is (storefront.js checkItem's own rule) and isn't. */
const couldBe = (query) => query.eq('status', 'active').not('is_orderable', 'is', true).in('kind', ORDERABLE_KINDS)
  .gte('price_cents', MIN_ORDERABLE_CENTS).or('price_max_cents.is.null,price_max_cents.eq.0');

/**
 * @returns {Promise<{ orderable_items: number, items_to_turn_on: number }|null>} null when they can't be counted, so
 *   nobody is told a number that isn't so
 */
async function counts(businessId) {
  const from = () => supabaseAdmin.from(TABLE).select('id', { count: 'exact', head: true }).eq('business_user_id', businessId);
  try {
    const [on, off] = await Promise.all([from().eq('status', 'active').eq('is_orderable', true), couldBe(from())]);
    if (on.error || off.error || on.count == null || off.count == null) throw new Error((on.error || off.error)?.message || 'no count');
    return { orderable_items: on.count, items_to_turn_on: off.count };
  } catch (err) {
    logger.warn('businessCommerce.orderable_items_uncounted', { businessId, error: err.message });
    return null;
  }
}

/** The settings as the team sees them, with those counts while the business takes orders (only then do they matter). */
async function withCounts(businessId, view) {
  return view.ordering_enabled ? { ...view, ...(await counts(businessId)) } : view;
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

module.exports = { ORDERABLE_KINDS, MIN_ORDERABLE_CENTS, withCounts, turnOn };
