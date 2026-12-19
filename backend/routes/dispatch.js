'use strict';

/**
 * Real-World Dispatch, Stage 2 (mounted at /api/dispatch). The rules are in services/dispatch/; this file checks the
 * shape of a request, calls the versioned service (`dispatch.v1`) and answers.
 *
 * All of it is behind the switch `real_world_dispatch`, read per caller: while it is off for someone, every route here
 * answers the same 404 an address that doesn't exist would, signed in or not. Every answer is private
 * (`Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow`): nothing here is ever a public page.
 *
 *   The requester
 *     GET  /categories                         the kinds of work, for a picker
 *     POST /draft                              "What do you need?" → a drafting dispatch and who could be asked
 *     POST /:id/route                          privately ask the chosen businesses
 *     GET  /mine?status=active|closed&cursor=  their dispatches, with the quotes that arrived
 *   Either side (the answer is the caller's role's view; a team member passes business_id)
 *     GET  /:id
 *   A business
 *     GET  /invites/mine?business_id=          its open quote requests
 *     GET  /jobs/mine?business_id=&status=     the dispatches it was chosen for
 *
 * A body is checked here, by hand: a refusal names the field and never repeats what was typed (a request's words and
 * an access note are not for the logs).
 */

const express = require('express');
const { contentCreationLimiter } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');
const { isStripeFault } = require('../services/businessMoney/shared');
const dispatch = require('../services/dispatch');
const { member, privateAnswer, NOT_FOUND } = require('../services/dispatch/gate');

const router = express.Router();
const { v1 } = dispatch;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.use(privateAnswer);

/** A refusal carries its status, code and words safe to show; about a dispatch that moved on, the dispatch as it is now. */
async function sendError(req, res, err, fallback) {
  if (err?.code === 'BLOCK_CHECK_UNAVAILABLE' || err?.code === 'INSIDER_CHECK_UNAVAILABLE') {
    return res.status(503).json({ error: "Couldn't check this right now. Please try again.", code: 'UNAVAILABLE' });
  }
  if (err?.statusCode && (err.statusCode < 500 || err.statusCode === 503) && !isStripeFault(err)) {
    let now = null;
    if (err.dispatchId && err.statusCode === 409) {
      now = await v1.readForRole({ user: req.user, dispatchId: err.dispatchId, businessId: businessIdOf(req) }).then((read) => read.dispatch).catch(() => null);
    }
    return res.status(err.statusCode).json({
      error: err.message, code: err.code || 'VALIDATION', ...(err.field ? { field: err.field } : {}), ...(now ? { dispatch: now } : {}),
      ...(err.room_id ? { room_id: err.room_id } : {}), ...(err.paid_text ? { paid_text: err.paid_text } : {}), ...(err.doors ? { doors: err.doors } : {}),
      ...(err.support_url ? { support_url: err.support_url } : {}),
    });
  }
  logger.error(fallback, { error: err?.message, code: err?.code });
  return res.status(500).json({ error: `${fallback}. Please try again.`, code: 'INTERNAL_ERROR' });
}

// ── Checking a body, without ever echoing it ─────────────────

const refuse = (field, message) => Object.assign(new Error(message), { statusCode: 400, code: 'VALIDATION', field });
const isObject = (value) => value != null && typeof value === 'object' && !Array.isArray(value);
const uuid = (value, field, { required = false } = {}) => {
  if (value == null || value === '') {
    if (required) throw refuse(field, 'This is missing.');
    return null;
  }
  if (typeof value !== 'string' || !UUID.test(value)) throw refuse(field, "That id isn't right.");
  return value.toLowerCase();
};
const text = (value, field, { max, required = false }) => {
  if (value == null || value === '') {
    if (required) throw refuse(field, 'This is missing.');
    return null;
  }
  if (typeof value !== 'string') throw refuse(field, 'This must be text.');
  if (value.length > max) throw refuse(field, `Keep this under ${max} characters.`);
  return value;
};
const uuidList = (value, field, { max }) => {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) throw refuse(field, `Choose up to ${max}.`);
  return value.map((id) => uuid(id, field, { required: true }));
};
const objectOrNull = (value, field) => {
  if (value == null) return value;
  if (!isObject(value)) throw refuse(field, "That isn't right.");
  return value;
};
const bodyOf = (req) => (isObject(req.body) ? req.body : {});
/** The business a team member acts for: `business_id` in the query of a read, in the body of a write. */
const businessIdOf = (req) => {
  const given = req.method === 'GET' ? req.query.business_id : bodyOf(req).business_id;
  return given == null || given === '' ? null : String(given);
};

// ── The requester ────────────────────────────────────────────

router.get('/categories', member, (req, res) => {
  res.json({ categories: v1.categories() });
});

router.post('/draft', member, contentCreationLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    const { made, ...answer } = await v1.createScope({
      user: req.user,
      prompt: text(body.prompt, 'prompt', { max: 1000, required: true }),
      dispatchKind: body.dispatch_kind == null ? null : text(body.dispatch_kind, 'dispatch_kind', { max: 20 }),
      homeId: uuid(body.home_id, 'home_id'),
      photoFileIds: uuidList(body.photo_file_ids, 'photo_file_ids', { max: 6 }),
      rebookBusinessId: uuid(body.rebook_business_id, 'rebook_business_id'),
      preferredWindow: objectOrNull(body.preferred_window, 'preferred_window') ?? null,
      clientRequestId: uuid(body.client_request_id, 'client_request_id', { required: true }),
    });
    res.status(made ? 201 : 200).json(answer);
  } catch (err) {
    await sendError(req, res, err, "Couldn't start this request");
  }
});

router.get('/mine', member, async (req, res) => {
  try {
    res.json(await v1.listMine({ user: req.user, status: req.query.status || 'active', cursor: req.query.cursor || null, limit: req.query.limit }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't load your requests");
  }
});

// ── A business ───────────────────────────────────────────────

router.get('/invites/mine', member, async (req, res) => {
  try {
    res.json(await v1.listInvites({ user: req.user, businessId: businessIdOf(req), cursor: req.query.cursor || null, limit: req.query.limit }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't load the quote requests");
  }
});

router.get('/jobs/mine', member, async (req, res) => {
  try {
    res.json(await v1.listJobs({
      user: req.user, businessId: businessIdOf(req), status: req.query.status || 'active', cursor: req.query.cursor || null, limit: req.query.limit,
    }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't load the jobs");
  }
});

// ── By id (after the fixed paths above) ──────────────────────

router.post('/:id/route', member, contentCreationLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    const edits = objectOrNull(body.scope_edits, 'scope_edits');
    res.json(await v1.route({
      user: req.user,
      dispatchId: req.params.id,
      selectedBusinessIds: uuidList(body.selected_business_ids, 'selected_business_ids', { max: 5 }),
      scopeEdits: edits ? {
        ...(edits.summary !== undefined ? { summary: text(edits.summary, 'scope_edits.summary', { max: 1000, required: true }) } : {}),
        ...(edits.urgency !== undefined ? { urgency: edits.urgency === null ? null : text(edits.urgency, 'scope_edits.urgency', { max: 20 }) } : {}),
        ...(edits.category !== undefined ? { category: text(edits.category, 'scope_edits.category', { max: 40, required: true }) } : {}),
      } : null,
      preferredWindow: objectOrNull(body.preferred_window, 'preferred_window'),
    }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't send this request");
  }
});

router.get('/:id', member, async (req, res) => {
  try {
    res.json(await v1.readForRole({ user: req.user, dispatchId: req.params.id, businessId: businessIdOf(req) }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't load this request");
  }
});

// Anything else under /api/dispatch: the one 404, so an address that exists can't be told from one that doesn't by
// someone the switch is off for.
router.use((req, res) => res.status(404).json(NOT_FOUND));

module.exports = router;
