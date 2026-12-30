'use strict';

/**
 * Whether a buyer was told that their order was turned down, ran out of time or was cancelled: asked by the look after a stopped server
 * (orders.sweepUntoldEnds). Their notice says it, by its own key. But a notice can be deleted, and then it must not come back: so one small note stays
 * beside it (AnalyticsEvent, by an id made from the order, as saleOrigin.js keeps one a sale). It names nobody.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { readByIds } = require('../businessMoney/shared');
const { eventId } = require('./saleOrigin');

const NOTICE = { declined: 'order_declined', expired: 'order_expired', cancelled: 'order_cancelled' };
const keyOf = (order) => `${NOTICE[order.status]}:${order.id}`;
const noteOf = (order) => eventId('end_told', order.id);

/** The notice is stored: noted. Nobody waits for it, and it never throws. */
async function note(order) {
  try {
    const { error } = await supabaseAdmin.from('AnalyticsEvent').upsert({ id: noteOf(order), event: 'order_end_told_v1', user_id: order.business_user_id, properties: {} },
      { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.warn('endTold.not_noted', { orderId: order.id, error: err.message });
  }
}

/** Which of these ended orders ({ id, status }) nobody has told their buyer of. Throws when it can't be read. */
async function untold(orders) {
  const [notices, notes] = await Promise.all([
    readByIds(orders.map(keyOf), (some) => supabaseAdmin.from('Notification').select('idempotency_key').in('idempotency_key', some)),
    readByIds(orders.map(noteOf), (some) => supabaseAdmin.from('AnalyticsEvent').select('id').in('id', some)),
  ]);
  const told = new Set([...notices.map((row) => row.idempotency_key), ...notes.map((row) => row.id)]);
  return orders.filter((order) => !told.has(keyOf(order)) && !told.has(noteOf(order)));
}

module.exports = { NOTICE, note, untold };
