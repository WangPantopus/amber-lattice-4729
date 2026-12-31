'use strict';

/**
 * A shop that accepts card orders by itself doesn't where a count is too old to go by (storefront.countIsOld): such an order waits for its yes, as at any
 * other shop, and the card is charged only then. The bag says so before anything is paid.
 *
 * Placing the order takes its things off the count, and with that a count typed by hand looks new. So what was found when the order was placed is kept on
 * its payment (`stock_check`), and it is looked at once more when the card is authorized: a register can have fallen silent in between.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { readByIds } = require('../businessMoney/shared');
const { countIsOld } = require('./storefront');

const COLUMNS = 'id, track_inventory, stock_quantity, external_provider, last_synced_at, updated_at, details';
const ASK = 'ask';
const FRESH = 'fresh';

/** For a bag as it is priced, before its things are taken off the count: ASK or FRESH. */
const forBag = (items, nowMs = Date.now()) => (items.some((item) => countIsOld(item, nowMs)) ? ASK : FRESH);

/**
 * Whether this order waits for the shop's own yes. `found`: what forBag said when it was placed; unknown (another try finished it, or it is from before this
 * was kept), a counted item is taken for an old one. So is an order whose items can't be read: asking the shop costs a tap, being wrong costs a refund.
 */
async function waits(order, found) {
  if (found === ASK) return true;
  try {
    const { data: lines, error } = await supabaseAdmin.from('BusinessOrderItem').select('catalog_item_id, stock_decremented').eq('order_id', order.id);
    if (error) throw error;
    if (found !== FRESH && (lines || []).some((line) => line.stock_decremented)) return true;
    const ids = [...new Set((lines || []).map((line) => line.catalog_item_id).filter(Boolean))];
    const items = await readByIds(ids, (some) => supabaseAdmin.from('BusinessCatalogItem').select(COLUMNS).in('id', some));
    return items.some((item) => countIsOld(item));
  } catch (err) {
    logger.warn('businessOrders.stock_check_unread', { orderId: order.id, error: err.message });
    return true;
  }
}

module.exports = { forBag, waits, ASK, FRESH };
