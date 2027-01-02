'use strict';

/**
 * Addresses we keep for orders, for /app/admin/addresses (services/businessCommerce/addressRequests.js). Mounted at /api/admin/addresses;
 * User.role 'admin' only, read again for each request.
 *
 *   GET  /             how many we keep, hold and removed
 *   GET  /keys         which key they are sealed with
 *   POST /find         { find, why, reference }: an order's number or an email, in the body so that it is in no address bar or log
 *   POST /:orderId     { action, why, reference, ask? }: show, ask (a second admin), allow (their yes), remove, keep, let_go, let_go_legal
 */

const express = require('express');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const requests = require('../services/businessCommerce/addressRequests');
const { stillAdmin } = require('./adminOrders');

const router = express.Router();
router.use(verifyToken, requireAdmin, stillAdmin);

const answer = (act) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await act(req));
  } catch (err) {
    if (err?.statusCode) return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.field ? { field: err.field } : {}) });
    logger.error('adminAddresses.failed', { error: err.message });
    return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL_ERROR' });
  }
};

router.get('/', answer(() => requests.overview()));
router.get('/keys', answer(() => requests.keys()));
router.post('/find', answer((req) => requests.find({ userId: req.user.id, body: req.body })));
router.post('/:orderId', answer((req) => requests.act({ userId: req.user.id, orderId: req.params.orderId, body: req.body })));

module.exports = router;
