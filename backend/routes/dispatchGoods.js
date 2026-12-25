'use strict';

/**
 * Goods in Real-World Dispatch, Stage 2 (Sub-Wave 2C; mounted at /api/dispatch/goods, before /api/dispatch). The rules
 * are in services/dispatch/goods/; this file checks the shape of a request, calls the service (`goods.v1`) and answers.
 *
 * All of it is behind the switch `real_world_dispatch`, read per caller: while it is off for someone, every route here
 * answers the same 404 an address that doesn't exist would. Selling and renting out also need
 * `real_world_dispatch_paid_goods`: off, those two modes do not exist for the person (the same 404). Every answer is
 * private (`Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow`): nothing here is ever a public page,
 * and there is no route that lists other people's items.
 *
 *   The owner (seller, lender, giver)
 *     GET  /options                         the modes, categories and limits open to this person
 *     GET  /selling-defaults  PUT           pickup times and choices, set once
 *     POST /items/draft-from-photos         a suggestion from the photos, and local comparables (nothing saved)
 *     POST /items                           a draft item
 *     PATCH /:id                            change it (ends offers made on the old terms)
 *     POST /:id/publish                     put it up
 *     PUT  /:id/floor                       the lowest price they would take (a sale)
 *     POST /:id/unpublish                   take it down
 *     POST /:id/offers/:offerId/approve     one tap, bound to the offer's terms
 *     POST /:id/offers/:offerId/decline
 *   Someone looking
 *     POST /wants                           what they are looking for → matches, or the offer to watch
 *     GET  /matches?want_id=
 *     POST /wants/:id/watch   DELETE        Demand Watch on / off
 *     GET  /:id/slots                       the times it can be collected
 *     POST /:id/questions                   a factual question, answered from the item's own facts
 *     POST /:id/offers        DELETE /:id/offers/mine
 *   Either of the two, once a pickup is booked
 *     POST /:id/handoff                     handed_off | picked_up | returned | return_confirmed
 *     POST /:id/window                      ask for / answer another pickup time
 *     POST /:id/cancel
 *     POST /:id/attention
 *     POST /:id/resolve                     end a problem between the two: sorted | give_back
 *     POST /:id/pay   POST /:id/pay/confirm  the approved person's card hold(s): the price; or the rent and the deposit
 *     POST /:id/refund                      the owner gives it all back, before it is paid out
 *     POST /:id/deposit                     a rental under attention: the owner proposes to keep part, the renter answers
 *     POST /:id/pickup-run                  the accepted person asks someone nearby to collect it (where the owner allows)
 *   A runner
 *     GET  /pickup-run/:runId               the item they are collecting: its name, the window, the address while open
 *     POST /pickup-run/:runId/collected     they have it
 *   Anyone it is for
 *     GET  /mine?side=offer|want|offers&status=
 *     GET  /:id                             the caller's own view
 *
 * A body is checked here, by hand: a refusal names the field and never repeats what was typed (an item's words and an
 * access note are not for the logs).
 */

const express = require('express');
const { contentCreationLimiter, financialWriteLimiter } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');
const { isStripeFault } = require('../services/businessMoney/shared');
const goods = require('../services/dispatch/goods');
const { member, privateAnswer, NOT_FOUND } = require('../services/dispatch/gate');
const itemFacts = () => require('../services/deals/items/private/facts');
const audience = () => require('../services/deals/items/private/audience');

const router = express.Router();
const { v1 } = goods;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.use(privateAnswer);

/** A refusal carries its status, code and words safe to show; about an item that moved on, the item as the caller reads it now. */
async function sendError(req, res, err, fallback) {
  if (err?.code === 'BLOCK_CHECK_UNAVAILABLE' || err?.code === 'INSIDER_CHECK_UNAVAILABLE') {
    return res.status(503).json({ error: "Couldn't check this right now. Please try again.", code: 'UNAVAILABLE' });
  }
  if (err?.statusCode && (err.statusCode < 500 || err.statusCode === 503) && !isStripeFault(err)) {
    let now = null;
    if (err.dispatchId && err.statusCode === 409) {
      now = await v1.read({ user: req.user, dispatchId: err.dispatchId }).then((read) => read.dispatch).catch(() => null);
    }
    return res.status(err.statusCode).json({
      error: err.message, code: err.code || 'VALIDATION', ...(err.field ? { field: err.field } : {}), ...(err.details ? { details: err.details } : {}),
      ...(now ? { dispatch: now } : {}), ...(err.pay ? { pay: err.pay } : {}),
    });
  }
  logger.error(fallback, { error: err?.message, code: err?.code });
  return res.status(500).json({ error: `${fallback}. Please try again.`, code: 'INTERNAL_ERROR' });
}

// ── Checking a body, without ever echoing it ─────────────────

const refuse = (field, message) => Object.assign(new Error(message), { statusCode: 400, code: 'VALIDATION', field });
const isObject = (value) => value != null && typeof value === 'object' && !Array.isArray(value);
const bodyOf = (req) => (isObject(req.body) ? req.body : {});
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
const object = (value, field, { required = false } = {}) => {
  if (value == null) {
    if (required) throw refuse(field, 'This is missing.');
    return undefined;
  }
  if (!isObject(value)) throw refuse(field, "That isn't right.");
  return value;
};
const whole = (value, field) => {
  if (value == null || value === '') return null;
  if (!Number.isSafeInteger(value) || value < 0) throw refuse(field, 'This must be a whole number.');
  return value;
};
const number = (value, field) => {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw refuse(field, 'This must be a number.');
  return value;
};

/** One route: the door, the handler, and the one way an error is answered. */
const route = (fallback, handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    await sendError(req, res, err, fallback);
  }
};

// ── Fixed paths (before /:id) ────────────────────────────────

router.get('/options', member, route("Couldn't load this", async (req, res) => {
  res.json(await v1.options({ user: req.user }));
}));

router.get('/selling-defaults', member, route("Couldn't load your pickup times", async (req, res) => {
  res.json(await v1.sellingDefaults({ user: req.user }));
}));

router.put('/selling-defaults', member, contentCreationLimiter, route("Couldn't save your pickup times", async (req, res) => {
  res.json(await v1.saveSellingDefaults({ user: req.user, body: bodyOf(req) }));
}));

router.post('/items/draft-from-photos', member, contentCreationLimiter, route("Couldn't read those photos", async (req, res) => {
  const body = bodyOf(req);
  const ids = uuidList(body.photo_file_ids, 'photo_file_ids', { max: 3 });
  if (!ids.length) throw refuse('photo_file_ids', 'Add a photo first.');
  res.json(await v1.draftFromPhotos({
    user: req.user, photoFileIds: ids, hint: text(body.hint, 'hint', { max: 200 }), homeId: uuid(body.home_id, 'home_id'),
    category: text(body.category, 'category', { max: 40 }), condition: text(body.condition, 'condition', { max: 20 }),
  }));
}));

router.post('/items', member, contentCreationLimiter, route("Couldn't save this", async (req, res) => {
  const body = bodyOf(req);
  const { made, ...answer } = await v1.createItem({
    user: req.user,
    routeMode: text(body.route_mode, 'route_mode', { max: 20, required: true }),
    homeId: uuid(body.home_id, 'home_id'),
    itemSpecs: object(body.item_specs, 'item_specs', { required: true }),
    terms: object(body.terms, 'terms') || null,
    photoFileIds: uuidList(body.item_specs?.photo_file_ids ?? body.photo_file_ids, 'item_specs.photo_file_ids', { max: 6 }),
    clientRequestId: uuid(body.client_request_id, 'client_request_id', { required: true }),
    // What the owner confirmed about it, from the list for its kind (docs/product/deal-agent/08-private-matches-contract.md); left out without that switch.
    itemFacts: await itemFacts().given(req.user, object(body.item, 'item'), body.item_specs?.category),
  });
  res.status(made ? 201 : 200).json(answer);
}));

router.post('/wants', member, contentCreationLimiter, route("Couldn't start this", async (req, res) => {
  const body = bodyOf(req);
  const { made, ...answer } = await v1.createWant({
    user: req.user,
    prompt: text(body.prompt, 'prompt', { max: 1000 }),
    query: text(body.query, 'query', { max: 80 }),
    category: text(body.category, 'category', { max: 40 }),
    maxPriceCents: whole(body.max_price_cents, 'max_price_cents'),
    modes: body.modes == null ? null : (Array.isArray(body.modes) ? body.modes.map((mode) => text(mode, 'modes', { max: 20, required: true })) : (() => { throw refuse('modes', "That isn't right."); })()),
    radiusMiles: number(body.radius_miles, 'radius_miles') ?? null,
    homeId: uuid(body.home_id, 'home_id'),
    clientRequestId: uuid(body.client_request_id, 'client_request_id', { required: true }),
  });
  if (!answer.dispatch) throw refuse('prompt', 'Say what you are looking for.');
  res.status(made ? 201 : 200).json(answer);
}));

router.post('/wants/:id/watch', member, contentCreationLimiter, route("Couldn't start watching", async (req, res) => {
  const body = bodyOf(req);
  res.json(await v1.watch({
    user: req.user, dispatchId: req.params.id,
    ...(body.radius_miles !== undefined ? { radiusMiles: number(body.radius_miles, 'radius_miles') } : {}),
    ...(body.max_price_cents !== undefined ? { maxPriceCents: whole(body.max_price_cents, 'max_price_cents') } : {}),
  }));
}));

router.delete('/wants/:id/watch', member, route("Couldn't stop watching", async (req, res) => {
  res.json(await v1.unwatch({ user: req.user, dispatchId: req.params.id }));
}));

router.get('/matches', member, route("Couldn't look for this", async (req, res) => {
  res.json(await v1.matches({ user: req.user, dispatchId: uuid(req.query.want_id, 'want_id', { required: true }) }));
}));

router.get('/pickup-run/:runId', member, route("Couldn't load this pickup", async (req, res) => {
  res.json(await v1.pickupFor({ user: req.user, runId: req.params.runId }));
}));

router.post('/pickup-run/:runId/collected', member, contentCreationLimiter, route("Couldn't save that", async (req, res) => {
  res.json(await v1.collected({ user: req.user, runId: req.params.runId }));
}));

router.get('/mine', member, route("Couldn't load this", async (req, res) => {
  const side = req.query.side || 'offer';
  if (!['offer', 'want', 'offers'].includes(side)) throw refuse('side', 'Choose offer, want or offers.');
  res.json(await v1.listMine({ user: req.user, side, status: req.query.status || 'active', cursor: req.query.cursor || null, limit: req.query.limit }));
}));

// ── By id ────────────────────────────────────────────────────

router.patch('/:id', member, contentCreationLimiter, route("Couldn't save this", async (req, res) => {
  const body = bodyOf(req);
  const photos = body.item_specs?.photo_file_ids ?? body.photo_file_ids;
  res.json(await v1.editItem({
    user: req.user, dispatchId: req.params.id,
    ...(body.item_specs !== undefined ? { itemSpecs: object(body.item_specs, 'item_specs', { required: true }) } : {}),
    ...(body.terms !== undefined ? { terms: object(body.terms, 'terms', { required: true }) } : {}),
    ...(photos !== undefined ? { photoFileIds: uuidList(photos, 'item_specs.photo_file_ids', { max: 6 }) } : {}),
  }));
}));

router.post('/:id/publish', member, contentCreationLimiter, route("Couldn't put this up", async (req, res) => {
  const body = bodyOf(req);
  const given = object(body.replaces, 'replaces');
  const replaces = given ? { listing_id: uuid(given.listing_id, 'replaces', { required: true }), review_key: text(given.review_key, 'replaces', { max: 64, required: true }) } : null;
  res.json(await v1.publish({
    user: req.user, dispatchId: req.params.id,
    ...(body.floor_cents !== undefined ? { floorCents: whole(body.floor_cents, 'floor_cents') } : {}),
    // `replaces: { listing_id, review_key }`: the public listing it takes the place of, as its seller reviewed that.
    beforeUp: (row) => audience().beforeUp(req.user, row, replaces),
  }));
}));

router.put('/:id/floor', member, contentCreationLimiter, route("Couldn't save that", async (req, res) => {
  res.json(await v1.setFloor({ user: req.user, dispatchId: req.params.id, floorCents: whole(bodyOf(req).floor_cents, 'floor_cents') }));
}));

router.post('/:id/unpublish', member, route("Couldn't take this down", async (req, res) => {
  res.json(await v1.takeDown({ user: req.user, dispatchId: req.params.id }));
}));

router.get('/:id/slots', member, route("Couldn't load the pickup times", async (req, res) => {
  res.json(await v1.slots({ user: req.user, dispatchId: req.params.id }));
}));

router.post('/:id/questions', member, contentCreationLimiter, route("Couldn't answer that", async (req, res) => {
  res.json(await v1.question({ user: req.user, dispatchId: req.params.id, question: text(bodyOf(req).question, 'question', { max: 300, required: true }) }));
}));

router.post('/:id/offers', member, contentCreationLimiter, route("Couldn't send your offer", async (req, res) => {
  const body = bodyOf(req);
  uuid(body.client_request_id, 'client_request_id');
  const { made, ...answer } = await v1.makeOffer({
    user: req.user, dispatchId: req.params.id,
    amountCents: whole(body.amount_cents, 'amount_cents'),
    window: object(body.window, 'window', { required: true }),
    days: whole(body.days, 'days'),
  });
  res.status(made ? 201 : 200).json(answer);
}));

router.delete('/:id/offers/mine', member, route("Couldn't take your offer back", async (req, res) => {
  res.json(await v1.withdraw({ user: req.user, dispatchId: req.params.id }));
}));

router.post('/:id/offers/:offerId/approve', member, contentCreationLimiter, route("Couldn't approve this offer", async (req, res) => {
  const body = bodyOf(req);
  res.json(await v1.approve({
    user: req.user, dispatchId: req.params.id, offerId: req.params.offerId,
    termsDigest: text(body.terms_digest, 'terms_digest', { max: 64, required: true }),
    accessKind: text(body.access_kind, 'access_kind', { max: 30 }),
    accessInstructions: text(body.access_instructions, 'access_instructions', { max: 500 }),
  }));
}));

router.post('/:id/offers/:offerId/decline', member, route("Couldn't pass on this offer", async (req, res) => {
  res.json(await v1.decline({ user: req.user, dispatchId: req.params.id, offerId: req.params.offerId }));
}));

router.post('/:id/handoff', member, contentCreationLimiter, route("Couldn't save that", async (req, res) => {
  const body = bodyOf(req);
  res.json(await v1.handoff({
    user: req.user, dispatchId: req.params.id,
    step: text(body.step, 'step', { max: 20, required: true }),
    mediaFileIds: uuidList(body.media_file_ids, 'media_file_ids', { max: 6 }),
    notes: text(body.notes, 'notes', { max: 500 }),
  }));
}));

router.post('/:id/window', member, contentCreationLimiter, route("Couldn't change the pickup time", async (req, res) => {
  const body = bodyOf(req);
  if (body.approve !== undefined) {
    if (typeof body.approve !== 'boolean') throw refuse('approve', 'Say yes or no.');
    return res.json(await v1.answerWindow({ user: req.user, dispatchId: req.params.id, approve: body.approve, termsDigest: text(body.terms_digest, 'terms_digest', { max: 64 }) }));
  }
  return res.json(await v1.askWindow({ user: req.user, dispatchId: req.params.id, window: object(body.window, 'window', { required: true }) }));
}));

router.post('/:id/cancel', member, route("Couldn't call this off", async (req, res) => {
  const body = bodyOf(req);
  if (body.relist !== undefined && typeof body.relist !== 'boolean') throw refuse('relist', 'Say yes or no.');
  res.json(await v1.cancel({ user: req.user, dispatchId: req.params.id, relist: body.relist === true }));
}));

router.post('/:id/attention', member, contentCreationLimiter, route("Couldn't report this", async (req, res) => {
  const body = bodyOf(req);
  res.json(await v1.attention({
    user: req.user, dispatchId: req.params.id,
    kind: text(body.kind, 'kind', { max: 30 }) || 'other',
    notes: text(body.notes, 'notes', { max: 500 }),
    mediaFileIds: uuidList(body.media_file_ids, 'media_file_ids', { max: 6 }),
  }));
}));

router.post('/:id/pickup-run', member, contentCreationLimiter, route("Couldn't ask for a pickup", async (req, res) => {
  const { made, ...answer } = await v1.pickupRun({ user: req.user, dispatchId: req.params.id, clientRequestId: uuid(bodyOf(req).client_request_id, 'client_request_id', { required: true }) });
  res.status(made ? 201 : 200).json(answer);
}));

router.post('/:id/pay', member, financialWriteLimiter, route("Couldn't start this payment", async (req, res) => {
  res.json(await v1.pay({ user: req.user, dispatchId: req.params.id, termsDigest: text(bodyOf(req).terms_digest, 'terms_digest', { max: 64, required: true }) }));
}));

router.post('/:id/pay/confirm', member, financialWriteLimiter, route("Couldn't check this payment", async (req, res) => {
  res.json(await v1.payConfirm({ user: req.user, dispatchId: req.params.id }));
}));

router.post('/:id/refund', member, financialWriteLimiter, route("Couldn't refund this", async (req, res) => {
  res.json(await v1.refund({ user: req.user, dispatchId: req.params.id }));
}));

router.post('/:id/deposit', member, financialWriteLimiter, route("Couldn't save that", async (req, res) => {
  const body = bodyOf(req);
  if (body.accept !== undefined) {
    if (typeof body.accept !== 'boolean') throw refuse('accept', 'Say yes or no.');
    return res.json(await v1.answerDeposit({ user: req.user, dispatchId: req.params.id, accept: body.accept, termsDigest: text(body.terms_digest, 'terms_digest', { max: 64 }) }));
  }
  return res.json(await v1.proposeDeposit({
    user: req.user, dispatchId: req.params.id, keptCents: whole(body.kept_cents, 'kept_cents'),
    mediaFileIds: uuidList(body.media_file_ids, 'media_file_ids', { max: 6 }), notes: text(body.notes, 'notes', { max: 500 }),
  }));
}));

router.post('/:id/resolve', member, contentCreationLimiter, route("Couldn't save that", async (req, res) => {
  res.json(await v1.resolve({ user: req.user, dispatchId: req.params.id, outcome: text(bodyOf(req).outcome, 'outcome', { max: 20, required: true }) }));
}));

router.get('/:id', member, route("Couldn't load this", async (req, res) => {
  res.json(await v1.read({ user: req.user, dispatchId: req.params.id }));
}));

// Anything else under /api/dispatch/goods: the one 404.
router.use((req, res) => res.status(404).json(NOT_FOUND));

module.exports = router;
