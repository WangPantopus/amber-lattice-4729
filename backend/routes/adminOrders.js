'use strict';

/**
 * Pantopus support, when a customer can't get their pickup code by themselves. Mounted at /api/admin/orders; User.role 'admin' only.
 *
 *   POST /:orderId/pickup-recovery  { action, reason, email? }
 *     new_code      a new pickup code, and the 15 minutes after five wrong tries end. The customer reads it on their order.
 *     guest_email   the address of an order placed without an account was mistyped: `email` takes its place, and every check made
 *                   with the old one ends. The customer then confirms the new address with six digits, as anyone would.
 *
 * Support never sees a code, and can't mark an order picked up. Who did it and why is written down first: no record, no change.
 */

const express = require('express');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const orders = require('../services/businessCommerce/orders');
const orderEvents = require('../services/businessCommerce/orderEvents');
const guestProof = require('../services/guestProof');

const router = express.Router();
router.use(verifyToken, requireAdmin);

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
const refuse = (res, status, code, error) => res.status(status).json({ error, code });

router.post('/:orderId/pickup-recovery', async (req, res) => {
  try {
    const { action } = req.body || {};
    const reason = String(req.body?.reason || '').trim();
    if (!['new_code', 'guest_email'].includes(action)) return refuse(res, 422, 'VALIDATION', 'Choose what to do.');
    if (reason.length < 10 || reason.length > 500) return refuse(res, 422, 'VALIDATION', 'Say why, in 10 to 500 characters.');
    const order = /^[0-9a-f-]{36}$/i.test(req.params.orderId) ? await orders.readOrder(req.params.orderId) : null;
    if (!order || !order.placed_at) return refuse(res, 404, 'NOT_FOUND', 'Not found');
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (action === 'guest_email') {
      if (order.customer_user_id || !order.guest_email) return refuse(res, 409, 'NOT_A_GUEST_ORDER', 'This order belongs to an account. They sign in to open it.');
      if (email.length > 320 || !EMAIL.test(email)) return refuse(res, 422, 'VALIDATION', 'Enter the right email address.');
    }
    const { error } = await supabaseAdmin.from('BusinessAuditLog').insert({ business_user_id: order.business_user_id, actor_user_id: req.user.id,
      action: `support.order_${action}`, target_type: 'BusinessOrder', target_id: order.id, metadata: { order_number: order.order_number, reason } });
    if (error) {
      logger.error('adminOrders.not_recorded', { orderId: order.id, error: error.message });
      return refuse(res, 503, 'UNAVAILABLE', "This couldn't be written down, so nothing was changed. Please try again.");
    }
    if (action === 'new_code') await orders.newPickupCode(order, { unlock: true });
    else {
      // The address and every check made with the old one change together (guest_order_proof).
      await guestProof.correct(order, email);
      await orderEvents.addressCorrected({ ...order, guest_email: email });
    }
    logger.info('adminOrders.pickup_recovery', { orderId: order.id, action });
    return res.json({ ok: true });
  } catch (err) {
    if (err?.statusCode) return refuse(res, err.statusCode, err.code, err.message);
    logger.error('adminOrders.failed', { error: err.message });
    return refuse(res, 500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
  }
});

module.exports = router;
