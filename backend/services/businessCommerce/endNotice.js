'use strict';

/**
 * The notice that tells a buyer their order was turned down, ran out of time or was cancelled. Orders.sweepUntoldEnds takes a missing one for one that
 * was never sent, for an hour after the end. So whoever deletes theirs in that hour leaves a trace first (routes/notifications.js), or it would come back.
 *
 * The trace is a row among the jobs' short memories (`job_locks`), which end by themselves: a hash of the notice's own key and an end time, nothing of
 * the person, the business or the order, and in no metric. Only those few deletions write one.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { readByIds } = require('../businessMoney/shared');

const TYPES = { declined: 'order_declined', expired: 'order_expired', cancelled: 'order_cancelled' };
const LOOKED_FOR_MS = 60 * 60 * 1000;
const GRACE_MS = 10 * 60 * 1000;
const PREFIX = 'order-end-notice-gone:';

const keyOf = (order) => `${TYPES[order.status]}:${order.id}`;
const traceOf = (key) => PREFIX + crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);

/** Right before such a notice is deleted: { idempotency_key, created_at }. An older one isn't looked for any more. Throws when it can't be kept. */
async function beforeDeleting(notice) {
  const until = Date.parse(notice.created_at) + LOOKED_FOR_MS;
  if (!notice.idempotency_key || until < Date.now()) return;
  const { error } = await supabaseAdmin.from('job_locks').upsert({ job_name: traceOf(notice.idempotency_key), locked_by: 'deleted', expires_at: new Date(until + GRACE_MS).toISOString() },
    { onConflict: 'job_name', ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

/** Which of these ended orders ({ id, status }) had such a notice deleted. To be asked after the notices were read, as the trace comes before the deletion. */
async function deletedOf(orders) {
  const rows = await readByIds(orders.map((order) => traceOf(keyOf(order))), (some) => supabaseAdmin.from('job_locks').select('job_name').in('job_name', some));
  const gone = new Set(rows.map((row) => row.job_name));
  return new Set(orders.filter((order) => gone.has(traceOf(keyOf(order)))).map((order) => order.id));
}

/** The traces nobody needs any more. */
async function forgetOld(now = Date.now()) {
  const { error } = await supabaseAdmin.from('job_locks').delete().like('job_name', `${PREFIX}%`).lt('expires_at', new Date(now).toISOString());
  if (error) throw new Error(error.message);
}

module.exports = { TYPES, keyOf, beforeDeleting, deletedOf, forgetOld };
