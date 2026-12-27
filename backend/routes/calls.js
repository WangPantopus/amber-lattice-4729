'use strict';

/**
 * Voice calls between two people, mounted at /api/calls (services/calls/calls.js).
 *
 *   GET  /availability?user_id=   { can_call, person? }: whether a one-to-one chat offers the phone button
 *   GET  /live                    { call }: the call this person is on, or that rings for them now; null when none
 *   POST /                        { user_id, endpoint_id }: call someone. { result: ringing | busy | theirs, call, ice_servers, ice_transport_policy }
 *   GET  /:id                     { call }
 *   POST /:id/answer              { endpoint_id }: { call, ice_servers, ice_transport_policy }; 409 when it's over or answered elsewhere
 *   POST /:id/end                 { endpoint_id, failed? }: cancel, decline or hang up. { call }
 *   PUT  /device                  { platform: ios | android, token }: this installation can take calls
 *
 * endpoint_id is an id the device makes up for one call. How the devices connect goes over the socket (call:attach, call:signal).
 */

const express = require('express');
const Joi = require('joi');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const calls = require('../services/calls/calls');
const callPush = require('../services/calls/callPush');
const { isDeviceToken } = require('../services/push/apnsClient');

const router = express.Router();
const uuid = Joi.string().uuid().lowercase().required();
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const limiter = (max, message) => rateLimit({
  windowMs: 60_000,
  max,
  keyGenerator: (req) => req.user.id,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: message, code: 'CALL_RATE_LIMITED' }),
});
const startLimiter = limiter(10, "You've started a lot of calls. Try again in a minute.");
const stepLimiter = limiter(120, 'Too many requests. Please try again in a minute.');

/** Answers what `work` returns, or its refusal in words a person can read. */
const answer = (work, status = 200) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    return res.status(status).json(await work(req));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, code: err.code, ...(err.call ? { call: err.call } : {}) });
    logger.error('calls.request_failed', { requestId: req.requestId, path: req.route?.path, error: err.message });
    return res.status(503).json({ error: 'Calls are not available right now. Please try again.', code: 'UNAVAILABLE' });
  }
};

const callId = (req, res, next) => (Joi.string().uuid().validate(req.params.id).error
  ? res.status(404).json({ error: 'Call not found.', code: 'NOT_FOUND' }) : next());
const endpoint = validate(Joi.object({ endpoint_id: uuid }));

router.use(verifyToken);

router.get('/availability', stepLimiter, answer((req) => {
  const other = String(req.query.user_id || '');
  return Joi.string().uuid().validate(other).error ? { can_call: false } : calls.availability(req.user.id, other.toLowerCase());
}));

router.get('/live', stepLimiter, answer((req) => calls.live(req.user.id)));

router.put('/device', stepLimiter, validate(Joi.object({
  platform: Joi.string().valid('ios', 'android').required(), token: Joi.string().max(4096).required(),
})), answer(async (req) => {
  const { platform, token } = req.body;
  if (platform === 'ios' && !isDeviceToken(token)) throw Object.assign(new Error('Invalid token'), { status: 400, code: 'INVALID_TOKEN' });
  const deviceId = String(req.get('x-device-id') || '').trim();
  await callPush.register({ userId: req.user.id, platform, token, deviceId: DEVICE_ID.test(deviceId) ? deviceId.toLowerCase() : null });
  return { ok: true };
}));

router.post('/', startLimiter, validate(Joi.object({ user_id: uuid, endpoint_id: uuid })), answer((req) => calls.start({
  userId: req.user.id, otherUserId: req.body.user_id, endpointId: req.body.endpoint_id,
}), 201));

router.get('/:id', stepLimiter, callId, answer((req) => calls.get({ callId: req.params.id.toLowerCase(), userId: req.user.id })));

router.post('/:id/answer', stepLimiter, callId, endpoint, answer((req) => calls.answer({
  callId: req.params.id.toLowerCase(), userId: req.user.id, endpointId: req.body.endpoint_id,
})));

router.post('/:id/end', stepLimiter, callId, validate(Joi.object({ endpoint_id: uuid, failed: Joi.boolean().default(false) })),
  answer((req) => calls.end({
    callId: req.params.id.toLowerCase(), userId: req.user.id, endpointId: req.body.endpoint_id, failed: req.body.failed,
  })));

module.exports = router;
