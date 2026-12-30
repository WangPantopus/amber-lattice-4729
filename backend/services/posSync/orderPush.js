'use strict';

/**
 * Hands an accepted storefront order to the business's own POS (Wave D), when the business turned that on for its
 * Square or Shopify connection. Called after an order is accepted and never waited for: an order is accepted whether
 * or not a POS hears of it. Whatever goes wrong is written on the order (`external_sync_error`) for the team to see,
 * and nothing is thrown.
 *
 * The ticket carries the buyer's first name and the order code, the lines, and the buyer's note (D-INV-5): never a
 * last name, an email, a phone number or an address. An order that is brought or sent never goes there at all: not its note, not
 * where it goes, not what that costs (the founder, December 30, 2026).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const connections = require('./connections');
const { PosError, LABELS, clip } = require('./shared');

const PUSH_TO = ['square', 'shopify'];

/** The buyer as a counter may know them: a first name only. */
async function firstNameOf(order) {
  if (!order.customer_user_id) return clip(String(order.guest_name || '').trim().split(/\s+/)[0], 40) || 'Guest';
  try {
    // eslint-disable-next-line global-require
    const names = await require('../businessMoney/shared').personNames([order.customer_user_id]);
    return clip(names.get(String(order.customer_user_id))?.first, 40) || 'Customer';
  } catch (_) {
    return 'Customer';
  }
}

/**
 * The pickup time of an order placed for a later time, in words where its pickup location is ("Tue, Dec 29 · 11:00 AM
 * – 11:30 AM"); null for an order for now. A ticket made days ahead must say when it is for.
 */
async function pickupTextOf(order) {
  if (!order.scheduled_for_at) return null;
  // eslint-disable-next-line global-require
  const views = require('../businessCommerce/orderViews');
  return views.scheduleKeys(order, (await views.pickupZones([order])).get(order.location_id) || null).scheduled_pickup_text;
}

/** The ways of getting an order that a POS hears of: the buyer comes to the counter. */
const AT_THE_COUNTER = ['pickup', 'curbside'];

/** What the POS is told: built from the order's own rows, with nothing about the buyer beyond a first name. */
async function ticketOf(order) {
  if (!AT_THE_COUNTER.includes(order.fulfillment_mode)) throw new Error('An order that is brought or sent is never handed to a POS');
  const { data: lines, error } = await supabaseAdmin.from('BusinessOrderItem')
    .select('name_snapshot, quantity, unit_price_cents, modifiers_cents, selected_modifiers, item_note').eq('order_id', order.id).order('created_at');
  if (error) throw new Error(error.message);
  return {
    order_id: order.id,
    order_number: order.order_number,
    first_name: await firstNameOf(order),
    customer_note: clip([require('../businessCommerce/carSide').isCarSide(order) ? 'Bring it out to the car' : null, order.customer_note].filter(Boolean).join(' · ') || null, 300),
    ready_by_at: order.ready_by_at || null,
    pickup_text: await pickupTextOf(order),
    prep_minutes: order.prep_minutes || null,
    paid: order.payment_mode === 'prepaid',
    discount_cents: order.discount_cents || 0,
    total_cents: order.total_cents,
    lines: (lines || []).map((line) => ({
      name: line.name_snapshot,
      quantity: line.quantity,
      unit_cents: (line.unit_price_cents || 0) + (line.modifiers_cents || 0),
      modifiers_summary: (Array.isArray(line.selected_modifiers) ? line.selected_modifiers : []).map((m) => m?.option_name).filter(Boolean).join(', ') || null,
      note: clip(line.item_note, 200),
    })),
  };
}

/**
 * Writes what happened on the order and tells the team's open order screens, so "sent to the POS" or "enter it there
 * by hand" shows on the ticket without a refresh. Never throws.
 */
async function note(orderId, change) {
  try {
    const { data: order, error } = await supabaseAdmin.from('BusinessOrder').update(change).eq('id', orderId).select('*').maybeSingle();
    if (error) throw new Error(error.message);
    // eslint-disable-next-line global-require
    if (order) await require('../businessCommerce/orderEvents').toQueue(order, 'business:order:updated');
  } catch (err) {
    logger.warn('posSync.order_push_not_noted', { orderId, error: err.message });
  }
}

/** Pushes one accepted order. Resolves to what happened; never rejects. */
async function pushAcceptedOrder(order) {
  let provider = null;
  try {
    if (!order?.id || order.external_order_id || !AT_THE_COUNTER.includes(order.fulfillment_mode)) return { pushed: false };
    const rows = (await connections.list(order.business_user_id))
      .filter((row) => PUSH_TO.includes(row.provider) && row.status === 'active' && row.push_orders === true)
      .sort((a, b) => PUSH_TO.indexOf(a.provider) - PUSH_TO.indexOf(b.provider));
    const row = rows[0];
    if (!row) return { pushed: false };
    provider = row.provider;
    // eslint-disable-next-line global-require
    const posSync = require('./index');
    const api = posSync.OAUTH[provider];
    if (!api.configured()) throw new PosError('POS_NOT_CONFIGURED', `${LABELS[provider]} isn't available here.`);
    if (provider === 'square' && !row.external_location_id) throw new PosError('POS_LOCATION_REQUIRED', 'Choose which Square location takes orders.');
    const accessToken = await posSync.tokenFor(row);
    const sent = await api.pushOrder(accessToken, row, await ticketOf(order));
    await note(order.id, { external_provider: provider, external_order_id: sent.external_order_id, external_sync_error: null });
    return { pushed: true, provider, external_order_id: sent.external_order_id };
  } catch (err) {
    const words = err instanceof PosError && err.code !== 'POS_UPSTREAM_UNAVAILABLE' ? err.message
      : `${LABELS[provider] || 'The POS'} didn't answer, so this order wasn't sent to it. Enter it there by hand.`;
    if (!(err instanceof PosError)) logger.warn('posSync.order_push_failed', { orderId: order?.id, provider, error: err.message });
    if (order?.id && provider) await note(order.id, { external_provider: provider, external_sync_error: clip(words, 300) });
    return { pushed: false, provider, error: words };
  }
}

/** The hook the orders service calls after an accept: starts the push and returns at once. */
function afterAccepted(order) {
  setImmediate(() => { pushAcceptedOrder(order).catch(() => {}); });
}

module.exports = { afterAccepted, pushAcceptedOrder, ticketOf };
