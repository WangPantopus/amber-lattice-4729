const db = require('../config/supabaseAdmin');
const refunds = require('../services/paymentRefundService');
const logger = require('../utils/logger');
module.exports = async function reconcilePaymentRefunds() {
  const { data, error } = await db.from('PaymentRefundRequest').select('*')
    .in('status', ['pending', 'requires_action']).order('updated_at', { ascending: true }).limit(100);
  if (error) throw new Error('Refund recovery queue is unavailable');
  for (const request of data || []) {
    try { await refunds.recoverRequest(request); }
    catch (err) { logger.warn('Refund still awaiting confirmation', { requestId: request.id, errorCode: err.code || 'refund_pending' }); }
  }
  // One that staff settled at Stripe and closed, whose last step was cut off.
  for (const request of await refunds.halfClosed()) {
    try { await refunds.finishClosing(request); }
    catch (err) { logger.warn('A closed refund is not recorded yet', { requestId: request.id, error: err.message }); }
  }
  // A refund the customer's bank sent back: the admins hear of it, and of what changed since, once each.
  for (const paymentId of await refunds.returnedUntold()) {
    try { await refunds.tellReturned(paymentId); }
    catch (err) { logger.warn('Returned refund not looked at again', { paymentId, error: err.message }); }
  }
  // A membership ended for a creator who leaves, and the days it had left were never settled: staff hear, once.
  try { await require('../services/leavingMemberships').tellDaysUntold(); }
  catch (err) { logger.warn('Days of ended memberships not looked at', { error: err.message }); }
};
