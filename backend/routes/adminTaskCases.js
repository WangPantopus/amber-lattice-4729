'use strict';

/**
 * Support cases of tasks, on /app/admin/handovers beside the tasks that wait for a decision (services/gigCases.js). Mounted at /api/admin/task-cases;
 * User.role 'admin' only, as for the rest of that page (routes/paymentOps.js).
 *
 *   GET  /?case=      the open ones, the nearest deadline first, and those closed in the last two weeks; or one, by its id or its number
 *   POST /:caseId     { action: 'take' } | { action: 'hand_over', to } | { action: 'deadline', due_at } | { action: 'resolve', outcome, words, other_words? }
 *
 * Nothing here charges a card, gives money back or ends a task.
 */

const express = require('express');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const cases = require('../services/gigCases');

const router = express.Router();
router.use(verifyToken, requireAdmin);

const answer = (act) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await act(req));
  } catch (err) {
    const status = err.statusCode || err.status;
    if (status && status < 500) return res.status(status).json({ error: err.message, code: err.code });
    logger.error('admin task cases error', { error: err.message, caseId: req.params.caseId });
    return res.status(503).json({ error: req.method === 'GET' ? 'We couldn’t read these. Please try again.' : 'That wasn’t saved. Please try again.', code: 'UNAVAILABLE' });
  }
};

const ACTIONS = {
  take: (ids) => cases.take(ids),
  hand_over: (ids, body) => cases.handOver({ ...ids, to: body.to }),
  deadline: (ids, body) => cases.setDeadline({ ...ids, dueAt: body.due_at }),
  resolve: (ids, body) => cases.resolve({ ...ids, outcome: body.outcome, words: body.words, otherWords: body.other_words }),
};

router.get('/', answer((req) => cases.list({ adminId: req.user.id, find: typeof req.query.case === 'string' && req.query.case.trim() ? req.query.case.trim() : null })));
router.post('/:caseId', answer(async (req) => {
  const { action } = req.body || {};
  if (!Object.hasOwn(ACTIONS, String(action))) throw Object.assign(new Error('Look at this again.'), { statusCode: 400, code: 'INVALID_REQUEST' });
  const row = await ACTIONS[action]({ caseId: req.params.caseId, adminId: req.user.id }, req.body);
  logger.warn('[AUDIT] task-cases', { action: `task_case_${action}`, admin_user_id: req.user.id, case_id: row.id, gig_id: row.gig_id, timestamp: new Date().toISOString() });
  return { case: await cases.staffView(row, req.user.id) };
}));

module.exports = router;
