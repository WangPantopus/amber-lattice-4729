// ============================================================
// FASTVERIFY: faster home verification (founder, 2026-11-17)
//
//   GET  /api/homes/:id/verify-options             the person's level here and the ways they can verify it
//   POST /api/homes/:id/fast-check/phone/start     { phone, account_first_name?, account_last_name? } → { sent, resend_after_s }
//   POST /api/homes/:id/fast-check/phone/verify    { phone, code, account_first_name?, account_last_name? }
//                                                  → { result: 'verified'|'no_match'|'wrong_code', level, tries_left }
//   POST /api/homes/:id/fast-check/location/challenge                       → { challenge, expires_at }
//   POST /api/homes/:id/fast-check/location  { challenge, latitude, longitude, accuracy_m, mocked, platform, proof }
//        → { result: 'verified'|'confirmed'|'no_match'|'too_rough'|'not_counted', level, recheck_due_at }
//
// Mounted at /api/homes before the generic home router. Every answer is private and never stored by a cache. With
// home_fast_verify off for the person every route here answers 404 FAST_CHECK_OFF, and the apps keep today's sheet.
// The contract is SPEC section 4 (~/pantopus-home-verify/SPEC.md); services/homeFastCheckService.js does the work.
// ============================================================

const express = require('express');
const router = express.Router();

const verifyToken = require('../middleware/verifyToken');
const fastCheck = require('../services/homeFastCheckService');
const { platformFromRequest } = require('../services/authDeviceService');

const Joi = require('joi');
const validate = require('../middleware/validate');
const phoneCheck = require('../services/fastCheck/phoneCheck');
const locationCheck = require('../services/fastCheck/locationCheck');

const noStore = (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); };
// With home_fast_verify off for the person, every check route answers 404 FAST_CHECK_OFF before reading its body.
const fastOn = async (req, res, next) => {
  if (await fastCheck.flagOn(fastCheck.FLAGS.base, req.user)) return next();
  return fastCheck.sendError(res, new fastCheck.FastCheckError('FAST_CHECK_OFF'));
};
const name = Joi.string().trim().max(128).allow('', null);
const phoneStartSchema = Joi.object({ phone: Joi.string().trim().max(32).required(), account_first_name: name, account_last_name: name });
const locationSchema = Joi.object({
  challenge: Joi.string().max(512).required(),
  latitude: Joi.number().min(-90).max(90).required(),
  longitude: Joi.number().min(-180).max(180).required(),
  accuracy_m: Joi.number().min(0).max(100000).required(),
  mocked: Joi.boolean().required(),
  platform: Joi.string().valid('ios', 'android').required(),
  // The names in the rig README, and the ones the apps proposed (kind, client_data, data) for the same fields.
  proof: Joi.object({
    type: Joi.string().valid('app_attest', 'play_integrity'),
    kind: Joi.string().valid('app_attest', 'play_integrity', 'attestation', 'assertion'),
    reading: Joi.string().max(1024),
    client_data: Joi.string().max(1024),
    key_id: Joi.string().max(128),
    attestation: Joi.string().max(20000),
    data: Joi.string().max(20000),
    token: Joi.string().max(20000),
  }).allow(null),
});
const phoneVerifySchema = Joi.object({ phone: Joi.string().trim().max(32).required(), code: Joi.string().trim().max(10).required(),
  account_first_name: name, account_last_name: name });

router.get('/:id/verify-options', noStore, verifyToken, async (req, res) => {
  try {
    // ?v=2 (VERIFY2): the apps that know the new sheet ask for it; it is answered only with home_verify_v2 on for the person.
    const ask = { homeId: req.params.id, user: req.user, platform: platformFromRequest(req) };
    const options = req.query.v === '2' ? await require('../services/homeVerifyV2').options(ask) : await fastCheck.verifyOptions(ask);
    return res.status(200).json(options);
  } catch (error) {
    return fastCheck.sendError(res, error);
  }
});

router.post('/:id/fast-check/phone/start', noStore, verifyToken, fastOn, validate(phoneStartSchema), async (req, res) => {
  try {
    return res.status(200).json(await phoneCheck.start({ homeId: req.params.id, user: req.user, phone: req.body.phone,
      firstName: req.body.account_first_name, lastName: req.body.account_last_name }));
  } catch (error) {
    return fastCheck.sendError(res, error);
  }
});

router.post('/:id/fast-check/phone/verify', noStore, verifyToken, fastOn, validate(phoneVerifySchema), async (req, res) => {
  try {
    return res.status(200).json(await phoneCheck.verify({ homeId: req.params.id, user: req.user, phone: req.body.phone,
      code: req.body.code, firstName: req.body.account_first_name, lastName: req.body.account_last_name }));
  } catch (error) {
    return fastCheck.sendError(res, error);
  }
});

router.post('/:id/fast-check/location/challenge', noStore, verifyToken, fastOn, async (req, res) => {
  try {
    return res.status(200).json(await locationCheck.challenge({ homeId: req.params.id, user: req.user, platform: platformFromRequest(req) }));
  } catch (error) {
    return fastCheck.sendError(res, error);
  }
});

router.post('/:id/fast-check/location', noStore, verifyToken, fastOn, validate(locationSchema), async (req, res) => {
  try {
    return res.status(200).json(await locationCheck.check({ homeId: req.params.id, user: req.user, input: req.body }));
  } catch (error) {
    return fastCheck.sendError(res, error);
  }
});

// ── VERIFY2 (home_verify_v2; the contract is SPEC-2, sections 3.2, 3.5 and 3.6) ─────────────────────────────────────
//   POST /api/homes/:id/fast-check/id/start  { platform }                       → { verification_url }
//   GET  /api/homes/:id/fast-check/id                                           → { state, level }
//   POST /api/homes/:id/sale-answer          { answer }                         → { leave, level, needs_check }
//   GET  /api/homes/:id/ownership-claims/:claimId/owner-notice                  → { state, opens_at }
//   POST /api/homes/:id/ownership-claims/:claimId/objection { reason, note? }   → { received }
const verifyV2 = require('../services/homeVerifyV2');
const idCheck = require('../services/fastCheck/idCheck');
const ownerCheck = require('../services/ownerCheck');
const { identityCheckLimiter, homeIdCheckStatusLimiter, ownershipClaimLimiter } = require('../middleware/rateLimiter');

const v2On = async (req, res, next) => (await verifyV2.isOn(req.user) ? next()
  : fastCheck.sendError(res, new fastCheck.FastCheckError('FAST_CHECK_OFF')));
const idStartSchema = Joi.object({ platform: Joi.string().valid('web', 'ios', 'android').default('web') });
const saleSchema = Joi.object({ answer: Joi.string().valid('still_here', 'moved_out').required() });
const objectionSchema = Joi.object({ reason: Joi.string().valid('not_the_owner', 'dont_know', 'other').required(),
  note: Joi.string().trim().max(500).allow('', null) });

router.post('/:id/fast-check/id/start', noStore, verifyToken, fastOn, v2On, identityCheckLimiter, validate(idStartSchema), async (req, res) => {
  try {
    return res.status(200).json(await idCheck.start({ homeId: req.params.id, user: req.user, platform: req.body.platform }));
  } catch (error) {
    return fastCheck.sendError(res, error);
  }
});

router.get('/:id/fast-check/id', noStore, verifyToken, fastOn, v2On, homeIdCheckStatusLimiter, async (req, res) => {
  try {
    return res.status(200).json(await idCheck.status({ homeId: req.params.id, user: req.user }));
  } catch (error) {
    return fastCheck.sendError(res, error);
  }
});

router.post('/:id/sale-answer', noStore, verifyToken, v2On, validate(saleSchema), async (req, res) => {
  try {
    return res.status(200).json(await verifyV2.answerSale({ homeId: req.params.id, user: req.user, answer: req.body.answer }));
  } catch (error) {
    return fastCheck.sendError(res, error);
  }
});

// The people at the home may have the switch off themselves (a tester's home): the claim's own wait says whether there is a notice.
router.get('/:id/ownership-claims/:claimId/owner-notice', noStore, verifyToken, async (req, res) => {
  try {
    return res.status(200).json(await ownerCheck.notice({ homeId: req.params.id, claimId: req.params.claimId, userId: req.user.id }));
  } catch (error) {
    return ownerCheck.sendError(res, error);
  }
});

router.post('/:id/ownership-claims/:claimId/objection', noStore, verifyToken, ownershipClaimLimiter, validate(objectionSchema), async (req, res) => {
  try {
    return res.status(200).json(await ownerCheck.object({ homeId: req.params.id, claimId: req.params.claimId, userId: req.user.id,
      reason: req.body.reason, note: req.body.note || null }));
  } catch (error) {
    return ownerCheck.sendError(res, error);
  }
});

module.exports = router;
