'use strict';

/**
 * Fast business onboarding: find your business, its prefill, the proof ladder and the business file
 * (docs/product/fast-business-onboarding/CONTRACT.md §5). Mounted on /api/businesses before routes/businesses.js.
 *
 *   GET   /find                                 business_claim  merged search (records, catalog, map); with
 *                                                                 ?candidate=cat:<id>, exactly that catalog candidate
 *   POST  /enrich-preview                       business_claim  the prefill for one candidate
 *   POST  /from-website                         business_claim  { url }: /find's answer made from the owner's own website
 *   POST  /:businessId/claim/phone/start|confirm  business_claim  the record's or listing's phone, text or call
 *   POST  /:businessId/claim/domain/start|confirm business_claim  an email at the business's own domain
 *   POST  /:businessId/claim/dns/start|confirm    business_claim  DNS TXT or homepage meta tag
 *   POST  /:businessId/claim/mail/start|confirm   business_claim  a postcard to the commercial address
 *   GET   /:businessId/claim/status              business_claim
 *   GET   /:businessId/file                       business_file   the owner's business file
 *   PATCH /:businessId/file                       business_file   confirm, fix, hide or unhide a line
 *   POST  /:businessId/file/website-check         business_file   what the business's website says differently
 *
 * Every route needs a signed-in person; with its switch off for them it answers 404 { error: 'Not found' }.
 * Business routes act for the business with profile.edit (services/businessActing.js).
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const requireFeatureFlag = require('../middleware/requireFeatureFlag');
const logger = require('../utils/logger');
const { actingForBusiness } = require('../services/businessActing');
const { ClaimError } = require('../services/businessClaim/evidence');
const { find } = require('../services/businessClaim/find');
const { enrichPreview } = require('../services/businessClaim/enrich');
const { fromWebsite } = require('../services/businessClaim/fromWebsite');
const ladder = require('../services/businessClaim/ladder');
const businessFile = require('../services/businessClaim/businessFile');
const { checkWebsite } = require('../services/businessClaim/websiteCheck');

const router = express.Router();
const claimOn = requireFeatureFlag('business_claim');
const fileOn = requireFeatureFlag('business_file');

const perPerson = (windowMs, limit, message) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${req.user.id}:${req.params.businessId || ''}`,
  message: { error: message, code: 'rate_limited' },
});
const findLimiter = perPerson(60_000, 90, 'Too many searches. Wait a moment and try again.');
const enrichLimiter = perPerson(60_000, 20, 'Too many lookups. Wait a moment and try again.');
const websiteLimiter = perPerson(60_000, 6, 'Too many website checks. Wait a minute and try again.');
const startLimiter = perPerson(10 * 60_000, 15, 'Too many requests. Wait a few minutes and try again.');
const confirmLimiter = perPerson(10 * 60_000, 40, 'Too many tries. Wait a few minutes and try again.');

/** Acting for the business with profile.edit; the refusal is businessActing's. */
async function actingWithEdit(req, res, next) {
  const acting = await actingForBusiness({
    businessUserId: req.params.businessId, actorUserId: req.user.id, permission: 'profile.edit',
  });
  if (!acting.ok) return res.status(acting.status).json({ error: acting.error, code: acting.code });
  req.acting = acting;
  return next();
}

/** Run a handler; a ClaimError answers its sentence and code, anything else a plain 500. */
function answer(name, fn) {
  return async (req, res) => {
    try {
      const body = await fn(req);
      if (body == null) return res.status(404).json({ error: 'We couldn\'t find that business.', code: 'not_found' });
      return res.json(body);
    } catch (err) {
      if (err instanceof ClaimError) {
        return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
      }
      logger.error(`businessClaim.${name}_failed`, { error: err.message, businessId: req.params.businessId || null });
      return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal' });
    }
  };
}

const B = (req) => req.params.businessId;
const A = (req) => req.user.id;
const body = (req) => (req.body && typeof req.body === 'object' ? req.body : {});

router.get('/find', verifyToken, claimOn, findLimiter, answer('find', (req) => find(req.query || {})));

/** Ends when the app hangs up: the website reader stops with it. */
function hangUpSignal(req) {
  const hangUp = new AbortController();
  req.res.on('close', () => { if (!req.res.writableFinished) hangUp.abort(); });
  return hangUp.signal;
}

router.post('/enrich-preview', verifyToken, claimOn, enrichLimiter, answer('enrich', async (req) => {
  const result = await enrichPreview(body(req), { userId: A(req), signal: hangUpSignal(req) });
  if (result && result.unavailable) {
    throw new ClaimError(503, 'proof_unavailable', 'We can\'t look that business up right now. Try again soon.');
  }
  return result;
}));

router.post('/from-website', verifyToken, claimOn, websiteLimiter,
  answer('from_website', (req) => fromWebsite(body(req), { userId: A(req), signal: hangUpSignal(req) })));

const claim = [verifyToken, claimOn, actingWithEdit];
router.post('/:businessId/claim/phone/start', ...claim, startLimiter,
  answer('phone_start', (req) => ladder.phoneStart(B(req), A(req), body(req))));
router.post('/:businessId/claim/phone/confirm', ...claim, confirmLimiter,
  answer('phone_confirm', (req) => ladder.phoneConfirm(B(req), A(req), body(req))));
router.post('/:businessId/claim/domain/start', ...claim, startLimiter,
  answer('domain_start', (req) => ladder.domainStart(B(req), A(req), body(req))));
router.post('/:businessId/claim/domain/confirm', ...claim, confirmLimiter,
  answer('domain_confirm', (req) => ladder.domainConfirm(B(req), A(req), body(req))));
router.post('/:businessId/claim/dns/start', ...claim, startLimiter,
  answer('dns_start', (req) => ladder.dnsStart(B(req), A(req), body(req))));
router.post('/:businessId/claim/dns/confirm', ...claim, confirmLimiter,
  answer('dns_confirm', (req) => ladder.dnsConfirm(B(req), A(req), body(req))));
router.post('/:businessId/claim/mail/start', ...claim, startLimiter,
  answer('mail_start', (req) => ladder.mailStart(B(req), A(req), body(req))));
router.post('/:businessId/claim/mail/confirm', ...claim, confirmLimiter,
  answer('mail_confirm', (req) => ladder.mailConfirm(B(req), A(req), body(req))));
router.get('/:businessId/claim/status', ...claim,
  answer('status', (req) => ladder.claimStatus(B(req))));

const file = [verifyToken, fileOn, actingWithEdit];
router.get('/:businessId/file', ...file, answer('file', (req) => businessFile.readFile(B(req))));
router.patch('/:businessId/file', ...file, confirmLimiter,
  answer('file_patch', (req) => businessFile.changeFile(B(req), A(req), body(req))));
router.post('/:businessId/file/website-check', ...file, websiteLimiter,
  answer('website_check', (req) => checkWebsite(B(req), A(req), { signal: hangUpSignal(req) })));

module.exports = router;
