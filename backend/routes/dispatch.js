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
 *     POST /:id/approve                        pick a quote (with a deposit: the invoice to pay comes back)
 *     POST /:id/access                         give, change or take back how to get in
 *     POST /:id/confirm                        the work is done
 *     GET and POST /:id/home-save              requester reviews, then saves a Home entry
 *   Either side
 *     POST /:id/attention                      something is wrong: payouts held, the Pantopus team told
 *     POST /:id/cancel                         { reason? } from the requester, who may say why
 *     POST /:id/pay, /:id/pay/confirm          the card hold a dispatch waits on (paid help, a Crew Day)
 *     POST /:id/refund                         the one who was paid gives it back in full, before it is paid out
 *   (every write on /:id answers 409 USE_GOODS_ROUTE for an item between two people: those have their own routes)
 *   "Ways I Can Help" (a person's own, private choice to be asked)
 *     GET  /helper-preferences
 *     PUT  /helper-preferences
 *     GET  /urgent-window                     my separate, short-lived Task availability
 *     PUT  /urgent-window                     start or stop it at the revision I read
 *   A business, or a person who was asked
 *     GET  /invites/mine?business_id=          its open quote requests
 *     POST /invites/:inviteId/preview          what it would get for a price, before sending (priced for the requester, who is not named)
 *     POST /invites/:inviteId/respond          pass (silently) or send a quote (a real Wave C quote)
 *     GET  /jobs/mine?business_id=&status=     the dispatches it was chosen for
 *     POST /:id/status                         on the way, done (with proof)
 *
 * A body is checked here, by hand: a refusal names the field and never repeats what was typed (a request's words and
 * an access note are not for the logs).
 */

const express = require('express');
const { contentCreationLimiter, financialWriteLimiter } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');
const { isStripeFault } = require('../services/businessMoney/shared');
const dispatch = require('../services/dispatch');
const urgent = require('../services/urgentFanoutService');
const { member, privateAnswer, NOT_FOUND } = require('../services/dispatch/gate');
const { withoutAi, mayStartByItself } = require('../services/pulse/aiSetting');
const { CANCEL_REASONS } = require('../services/dispatch/store');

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
      ...(err.support_url ? { support_url: err.support_url } : {}), ...(err.pay ? { pay: err.pay } : {}), ...(err.needs ? { needs: err.needs } : {}),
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

/**
 * An item between two people (Sub-Wave 2C) is written only through its own routes, which keep its own order of money
 * and status. Someone who is part of it is told so; for anyone else the route goes on to its usual 404.
 */
async function itemsElsewhere(req, res, next) {
  try {
    if (UUID.test(req.params.id) && await v1.isGoodsParty({ user: req.user, dispatchId: req.params.id })) {
      return res.status(409).json({ error: 'This is done from the item itself.', code: 'USE_GOODS_ROUTE' });
    }
    return next();
  } catch (err) {
    return sendError(req, res, err, "Couldn't check this request");
  }
}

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
      withoutAi: withoutAi(req) || !(await mayStartByItself(req)),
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

// ── "Ways I Can Help" ─────────────────────────────────────────

router.get('/helper-preferences', member, async (req, res) => {
  try {
    res.json(await v1.helperPreferences({ user: req.user }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't load this");
  }
});

router.put('/helper-preferences', member, contentCreationLimiter, async (req, res) => {
  try {
    res.json(await v1.setHelperPreferences({ user: req.user, body: bodyOf(req) }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't save this");
  }
});

// A person can stop this even after losing eligibility. Never take an actor
// from the request body. Only an active window with verified access can
// identify the Home. The underlying membership grant stays private.
// Older servers that cannot read the current revision must not take a write.
function urgentWindowAvailable(_req, res, next) {
  if (typeof urgent.getUrgentWindow !== 'function' || typeof urgent.setUrgentWindow !== 'function') {
    return res.status(404).json(NOT_FOUND);
  }
  return next();
}

router.get('/urgent-window', member, urgentWindowAvailable, async (req, res) => {
  try {
    const { revision, configured, paused, enabled, active, eligibility_unknown, home_id, until, radius_miles, categories, channels } =
      await urgent.getUrgentWindow({ user: req.user });
    const state = { revision, configured, paused, enabled, active };
    if (enabled === true && eligibility_unknown === true) {
      return res.json({ ...state, active: false, eligibility_unknown: true });
    }
    if (enabled === true && active === true && home_id) {
      return res.json({ ...state, home_id, until, radius_miles, categories, channels });
    }
    res.json({ ...state, active: false });
  } catch (err) {
    await sendError(req, res, err, "Couldn't check your availability");
  }
});

router.put('/urgent-window', member, urgentWindowAvailable, contentCreationLimiter, async (req, res) => {
  try {
    const { revision } = await urgent.setUrgentWindow({ user: req.user, body: bodyOf(req) });
    res.json({ revision });
  } catch (err) {
    await sendError(req, res, err, "Couldn't save your availability");
  }
});

// ── Crew Days (a crew's own view of one, and moving its date) ─

router.get('/crew-days/:groupId', member, async (req, res) => {
  try {
    res.json(await v1.crewDay({ user: req.user, groupId: req.params.groupId, businessId: businessIdOf(req) }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't load this crew day");
  }
});

router.post('/crew-days/:groupId/reschedule', member, contentCreationLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    res.json(await v1.rescheduleCrewDay({
      user: req.user, groupId: req.params.groupId, businessId: businessIdOf(req),
      window: objectOrNull(body.window, 'window'), reason: text(body.reason, 'reason', { max: 200 }),
    }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't move this crew day");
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

router.post('/invites/:inviteId/preview', member, contentCreationLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    res.json(await v1.previewQuote({
      user: req.user,
      inviteId: req.params.inviteId,
      businessId: uuid(body.business_id, 'business_id'),
      body: {
        quote_cents: body.quote_cents,
        deposit_cents: body.deposit_cents,
        tax_cents: body.tax_cents,
        title: text(body.title, 'title', { max: 120 }),
        line_items: body.line_items == null ? null : (Array.isArray(body.line_items) ? body.line_items : [null]),
      },
    }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't price this");
  }
});

router.post('/invites/:inviteId/respond', member, financialWriteLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    const action = text(body.action, 'action', { max: 20, required: true });
    const answer = await v1.respond({
      user: req.user,
      inviteId: req.params.inviteId,
      businessId: uuid(body.business_id, 'business_id'),
      body: action !== 'quote' ? { action } : {
        action,
        quote_id: uuid(body.quote_id, 'quote_id'),
        quote_cents: body.quote_cents,
        deposit_cents: body.deposit_cents,
        tax_cents: body.tax_cents,
        quote_scope_notes: text(body.quote_scope_notes, 'quote_scope_notes', { max: 1000 }),
        proposed_window: objectOrNull(body.proposed_window, 'proposed_window') ?? null,
        title: text(body.title, 'title', { max: 120 }),
        line_items: body.line_items == null ? null : (Array.isArray(body.line_items) ? body.line_items : [null]),
        expires_at: text(body.expires_at, 'expires_at', { max: 40 }),
        client_request_id: uuid(body.client_request_id, 'client_request_id'),
      },
    });
    if (action !== 'quote') return res.json(answer);
    const { made, ...rest } = answer;
    return res.status(made ? 201 : 200).json(rest);
  } catch (err) {
    return sendError(req, res, err, "Couldn't answer this request");
  }
});

// ── By id (after the fixed paths above) ──────────────────────

router.post('/:id/route', member, itemsElsewhere, contentCreationLimiter, async (req, res) => {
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
      // Sub-Wave 2B: ask people (the server chooses whom), or start or join a Crew Day.
      routeMode: text(body.route_mode, 'route_mode', { max: 20 }),
      offerCents: body.offer_cents == null ? null : body.offer_cents,
      crewDay: body.crew_day === true,
      crewDayGroupId: uuid(body.crew_day_group_id, 'crew_day_group_id'),
    }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't send this request");
  }
});

router.post('/:id/refund', member, itemsElsewhere, financialWriteLimiter, async (req, res) => {
  try {
    res.json(await v1.refund({ user: req.user, dispatchId: req.params.id, businessId: businessIdOf(req) }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't give this back");
  }
});

router.post('/:id/pay', member, itemsElsewhere, financialWriteLimiter, async (req, res) => {
  try {
    res.json(await v1.pay({ user: req.user, dispatchId: req.params.id }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't start this payment");
  }
});

router.post('/:id/pay/confirm', member, itemsElsewhere, financialWriteLimiter, async (req, res) => {
  try {
    res.json(await v1.payConfirm({ user: req.user, dispatchId: req.params.id }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't check this payment");
  }
});

router.post('/:id/approve', member, itemsElsewhere, financialWriteLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    res.json(await v1.approve({
      user: req.user,
      dispatchId: req.params.id,
      // Left out only to approve a moved Crew Day again (a `changed` dispatch): the service asks for it otherwise.
      inviteId: uuid(body.invite_id, 'invite_id'),
      termsDigest: text(body.terms_digest, 'terms_digest', { max: 64, required: true }),
      accessKind: text(body.access_kind, 'access_kind', { max: 40 }),
      accessInstructions: text(body.access_instructions, 'access_instructions', { max: 500 }),
    }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't approve this quote");
  }
});

router.post('/:id/access', member, itemsElsewhere, contentCreationLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    res.json(await v1.setAccess({
      user: req.user,
      dispatchId: req.params.id,
      revoke: body.revoke === true,
      accessKind: text(body.access_kind, 'access_kind', { max: 40 }),
      accessInstructions: text(body.access_instructions, 'access_instructions', { max: 500 }),
    }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't save how to get in");
  }
});

router.post('/:id/status', member, itemsElsewhere, contentCreationLimiter, async (req, res) => {
  try {
    const body = bodyOf(req);
    const proof = objectOrNull(body.completion_proof, 'completion_proof');
    res.json(await v1.status({
      user: req.user,
      dispatchId: req.params.id,
      businessId: businessIdOf(req),
      status: text(body.status, 'status', { max: 20, required: true }),
      completionProof: proof ? {
        notes: text(proof.notes, 'completion_proof.notes', { max: 1000 }),
        media_file_ids: uuidList(proof.media_file_ids, 'completion_proof.media_file_ids', { max: 6 }),
      } : null,
    }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't update this job");
  }
});

router.post('/:id/confirm', member, itemsElsewhere, financialWriteLimiter, async (req, res) => {
  try {
    res.json(await v1.complete({ user: req.user, dispatchId: req.params.id }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't confirm this");
  }
});

async function homeRecord(req, res) {
  try {
    if (businessIdOf(req)) return res.status(404).json(NOT_FOUND);
    const body = bodyOf(req);
    const saving = req.method === 'POST';
    if (saving && (body.save !== true || typeof body.review !== 'string' || !/^[0-9a-f]{64}$/.test(body.review)
      || Object.keys(body).some((key) => key !== 'save' && key !== 'review'))) {
      throw refuse('review', 'Review the Home entry and confirm before saving.');
    }
    res.json(await v1.homeRecord({ user: req.user, dispatchId: req.params.id, review: saving ? body.review : null }));
  } catch (err) {
    await sendError(req, res, err, 'Couldn’t check this Home entry');
  }
}

router.get('/:id/home-save', member, itemsElsewhere, homeRecord);
router.post('/:id/home-save', member, itemsElsewhere, contentCreationLimiter, homeRecord);

router.post('/:id/attention', member, itemsElsewhere, financialWriteLimiter, async (req, res) => {
  try {
    // No words are taken here: what is wrong is written to the team at the answer's `attention.support_url`.
    res.json(await v1.attention({ user: req.user, dispatchId: req.params.id, businessId: businessIdOf(req) }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't report this");
  }
});

router.post('/:id/cancel', member, itemsElsewhere, financialWriteLimiter, async (req, res) => {
  try {
    // Why is the requester's to say or not; apps from before don't ask.
    const reason = bodyOf(req).reason || null;
    if (reason && !CANCEL_REASONS.includes(reason)) throw refuse('reason', 'Choose one of the reasons, or none.');
    res.json(await v1.cancel({ user: req.user, dispatchId: req.params.id, businessId: businessIdOf(req), reason }));
  } catch (err) {
    await sendError(req, res, err, "Couldn't cancel this");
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
