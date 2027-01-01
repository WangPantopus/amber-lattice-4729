'use strict';

/**
 * The notice that tells a buyer their order was turned down, ran out of time or was cancelled. For an hour after the end a missing one is told again
 * (orders.sweepUntoldEnds), so one that its buyer deleted must not look missing, nor may somebody who is late store it a second time.
 *
 *  - Deleted within that time, the row is emptied in one step and only its key stays, which is unique. So whoever is about to store the notice, however
 *    long they were held up, is refused by the database itself. Nothing of the person or the business stays: the row goes to the account nobody reads.
 *  - After its hour the notice isn't stored any more (`notAfter`, checked where it is stored). A database call takes ten seconds at most
 *    (config/supabaseClient.js), so ten minutes later no call from before can still arrive, and the emptied row goes too.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { SYSTEM_ACCOUNT_ID } = require('../penName/owner');

const TYPES = { declined: 'order_declined', expired: 'order_expired', cancelled: 'order_cancelled' };
const DELETED = 'order_end_notice_deleted';
const TOLD_FOR_MS = 60 * 60 * 1000;
const KEPT_FOR_MS = TOLD_FOR_MS + 10 * 60 * 1000;

const keyOf = (order) => `${TYPES[order.status]}:${order.id}`;
/** Until when the notice of this end may be stored. */
const notAfter = (order) => (order.closed_at ? new Date(Date.parse(order.closed_at) + TOLD_FOR_MS).toISOString() : null);

/** Deletes a person's own notice, if it is one of these. Answers whether it did. Throws when it couldn't. */
async function remove(id, userId) {
  const mine = (query) => query.eq('id', id).eq('user_id', userId).in('type', Object.values(TYPES));
  const young = new Date(Date.now() - KEPT_FOR_MS).toISOString();
  const { data: emptied, error } = await mine(supabaseAdmin.from('Notification').update({ user_id: SYSTEM_ACCOUNT_ID, type: DELETED, title: 'Deleted', body: null, link: null,
    metadata: {}, is_read: true })).gt('created_at', young).select('id');
  if (error) throw new Error(error.message);
  if (emptied?.length) return true;
  const { data: gone, error: kept } = await mine(supabaseAdmin.from('Notification').delete()).lte('created_at', young).select('id');
  if (kept) throw new Error(kept.message);
  return Boolean(gone?.length);
}

/** The emptied rows nobody needs any more. */
async function forgetOld(now = Date.now()) {
  const { error } = await supabaseAdmin.from('Notification').delete().eq('user_id', SYSTEM_ACCOUNT_ID).eq('type', DELETED).lt('created_at', new Date(now - KEPT_FOR_MS).toISOString());
  if (error) throw new Error(error.message);
}

module.exports = { TYPES, keyOf, notAfter, remove, forgetOld };
