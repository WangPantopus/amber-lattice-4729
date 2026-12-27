/**
 * Admin: address review queue.
 *
 * SCN-11 — the decision engine emits `manual_review` as the next action for six
 * verdicts and nothing consumed it. This is the surface that makes those
 * escalations actionable.
 *
 * Mounted at /api/admin/address-review. The screen is /app/admin/address-review.
 */

const express = require('express');
const router = express.Router();
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const addressReviewService = require('../services/addressValidation/addressReviewService');
const homeRemovalVotes = require('../services/homeRemovalVoteService');
const homeMovedOut = require('../services/homeMovedOutService');
const postcardReview = require('../services/homePostcardVerificationService');
const { writeAuditLog } = require('../utils/homePermissions');

// Every route here is admin-only.
router.use(verifyToken, requireAdmin);

// ── GET /queue ────────────────────────────────────────────────
// ?group=people: cases that decide something for a person. ?group=records: the rest. Without it, every open case.
// ?group=blocked: holds a reviewer kept with "It looks wrong", until one lifts them.
router.get('/queue', async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const status = req.query.status || null;
    const group = addressReviewService.GROUPS.includes(req.query.group) ? req.query.group : null;

    const { cases, total, error } = await addressReviewService.listOpenCases({ limit, offset, status, group });
    if (error) {
      return res.status(500).json({ error: 'Failed to load review queue' });
    }
    const [described, counts] = await Promise.all([addressReviewService.describeCases(cases), addressReviewService.countOpenCases()]);

    res.set('Cache-Control', 'private, no-store');
    return res.json({ cases: described, total, counts, limit, offset });
  } catch (err) {
    logger.error('adminAddressReview.queue error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load review queue' });
  }
});

// ── GET /:caseId ──────────────────────────────────────────────
router.get('/:caseId', async (req, res) => {
  try {
    const found = await addressReviewService.readCase({ caseId: req.params.caseId, reviewerId: req.user.id });
    if (!found) return res.status(404).json({ error: 'Case not found' });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ case: found });
  } catch (err) {
    logger.error('adminAddressReview.read error', { error: err.message });
    return res.status(500).json({ error: 'Failed to load the case' });
  }
});

// ── POST /:caseId/resolve ─────────────────────────────────────
const resolveSchema = Joi.object({
  outcome: Joi.string().valid('approved', 'rejected', 'dismissed').required(),
  note: Joi.string().trim().max(2000).allow('', null),
  // The case's updated_at as the reviewer read it.
  seen: Joi.string().isoDate().allow(null),
});

router.post('/:caseId/resolve', validate(resolveSchema), async (req, res) => {
  try {
    const { caseId } = req.params;
    const { outcome, note, seen } = req.body;
    const reviewerId = req.user.id;

    const refusal = await addressReviewService.decisionRefusal({ caseId, reviewerId, seen: seen || null });
    if (refusal) return res.status(refusal.status).json({ error: refusal.error, code: refusal.code });

    // Home claims PR 4: a probation dispute's case decides the dispute too; approving restores the membership.
    // Home claims PR 5: a contested household removal vote's case decides the vote too (homeRemovalVoteService).
    const result = await postcardReview.resolveDisputeCase({ caseId, reviewerId, outcome, note: note || null })
      || await homeRemovalVotes.resolveReviewCase({ caseId, reviewerId, outcome, note: note || null })
      // "This person moved out": approving ends their membership (homeMovedOutService).
      || await homeMovedOut.resolveCase({ caseId, reviewerId, outcome, note: note || null })
      || await addressReviewService.resolveCase({
        caseId, reviewerId, outcome, note: note || null,
      });

    if (!result.success) {
      // "already resolved" is a conflict, not a server error — two reviewers
      // acting at once should get a clear answer.
      const conflict = /already resolved|not found/i.test(result.error || '');
      return res.status(result.status || (conflict ? 409 : 500)).json({ error: result.error });
    }

    // Every reviewer action is recorded.
    await writeAuditLog(null, reviewerId, `ADDRESS_REVIEW_${outcome.toUpperCase()}`,
      'AddressReviewCase', caseId, { outcome, ...(result.holdKept ? { hold_kept: true } : {}) });

    return res.json({ message: 'Case resolved', outcome });
  } catch (err) {
    logger.error('adminAddressReview.resolve error', { error: err.message });
    return res.status(500).json({ error: 'Failed to resolve case' });
  }
});

// ── POST /:caseId/lift ────────────────────────────────────────
// Ends a hold that "It looks wrong" kept.
const liftSchema = Joi.object({
  note: Joi.string().trim().max(2000).allow('', null),
  seen: Joi.string().isoDate().allow(null),
});

router.post('/:caseId/lift', validate(liftSchema), async (req, res) => {
  try {
    const { caseId } = req.params;
    const reviewerId = req.user.id;
    const refusal = await addressReviewService.decisionRefusal({ caseId, reviewerId, seen: req.body.seen || null });
    if (refusal) return res.status(refusal.status).json({ error: refusal.error, code: refusal.code });

    const result = await addressReviewService.liftHold({ caseId, reviewerId, note: req.body.note || null });
    if (!result.success) return res.status(result.status || 500).json({ error: result.error });

    await writeAuditLog(null, reviewerId, 'ADDRESS_REVIEW_HOLD_LIFTED', 'AddressReviewCase', caseId);
    return res.json({ message: 'Hold lifted' });
  } catch (err) {
    logger.error('adminAddressReview.lift error', { error: err.message });
    return res.status(500).json({ error: 'Failed to lift the hold' });
  }
});

module.exports = router;
