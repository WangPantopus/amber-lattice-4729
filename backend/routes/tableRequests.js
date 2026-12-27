'use strict';

/**
 * Asking a café on Pantopus for a table (docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 6;
 * services/tables). Two routers:
 *
 * personRouter, mounted at /api/table-requests (signed in):
 *   GET  /places?business_id                                    where this person could ask at all, never on a public or cached page
 *   GET  /preview?business_id&location_id?&at&people&plan_id?   the sheet; it sends nothing
 *   POST /  { business_id, location_id?, at, people, plan_id?, client_request_id }   asks, once
 *   GET  /:id                                                    one of their own requests
 *   POST /:id/take { change? } | /:id/let-go | /:id/withdraw     their answer; `change`: they take it although its plan has changed
 *   POST /:id/ask-again { at, client_request_id }                the same café for the time its plan is at now; the old table goes back
 *   POST /:id/keep { change }                                    the table stays although its plan has changed; ends the question about it
 *
 * `device_time_zone` on any of them: whose clock the person reads by.
 *
 * businessRouter, mounted at /api/businesses, for staff with orders.manage or bookings.manage:
 *   GET  /:businessId/table-requests                             { requests, as_of }
 *   POST /:businessId/table-requests/:requestId/answer           { answer: hold | other_time | no | take_back | stop, until?, at? }
 *
 * The switch is asked for the person, and only for a new request. A refusal because it moved on carries the request as it stands.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { checkBusinessPermission } = require('../utils/businessPermissions');
const { actingForBusiness } = require('../services/businessActing');
const tables = require('../services/tables');

const personRouter = express.Router();
const businessRouter = express.Router();

const privateAnswer = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};
const limiter = (name, limit) => rateLimit({
  windowMs: 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => `${name}:${req.user.id}`,
  message: { error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED' },
});

/** Answers an error; `view` draws the request a refusal carries (`err.row`). */
async function refused(res, err, view, logLine) {
  if (!err?.statusCode) {
    logger.error(logLine, { error: err?.message });
    return res.status(503).json({ error: "That didn't send. Try again.", code: 'TABLES_UNAVAILABLE' });
  }
  const request = err.row ? await view(err.row).catch(() => null) : null;
  return res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.confirm ? { confirm: err.confirm } : {}), ...(request ? { request } : {}) });
}

const deviceZone = (req) => req.query.device_time_zone || req.body?.device_time_zone || null;
/** The request as its person reads it. */
const own = (req, row) => tables.viewForPerson(row, req.user, { deviceZone: deviceZone(req) });

const forPerson = (act) => async (req, res) => {
  try {
    res.json(await act(req));
  } catch (err) {
    await refused(res, err, (row) => own(req, row), 'Table request error');
  }
};

const newOnes = async (req, res, next) => {
  if (await tables.isOn(req.user)) return next();
  return res.status(404).json({ error: 'Not found', code: 'TABLE_REQUESTS_OFF' });
};

personRouter.use(privateAnswer, verifyToken);
personRouter.get('/places', newOnes, limiter('tables-places', 60), forPerson((req) => tables.places(req.user, req.query)));
personRouter.get('/preview', newOnes, limiter('tables-preview', 60), forPerson((req) => tables.preview(req.user, req.query)));
personRouter.post('/', newOnes, limiter('tables-ask', 20), forPerson(async (req) => ({ request: await own(req, await tables.ask(req.user, req.body || {})) })));
personRouter.get('/:id', limiter('tables-read', 120), forPerson(async (req) => ({ request: await own(req, await tables.ofPerson(req.user.id, req.params.id)) })));
personRouter.post('/:id/ask-again', newOnes, limiter('tables-ask', 20), forPerson(async (req) => ({ request: await own(req, await tables.askAgain(req.user, req.params.id, req.body || {}, { deviceZone: deviceZone(req) })) })));
for (const [path, what] of [['take', 'take'], ['let-go', 'let_go'], ['withdraw', 'withdraw']]) {
  personRouter.post(`/:id/${path}`, limiter('tables-answer', 60), forPerson(async (req) => ({ request: await own(req, await tables.act(req.user, req.params.id, what, { deviceZone: deviceZone(req), change: req.body?.change })) })));
}

personRouter.post('/:id/keep', limiter('tables-answer', 60), forPerson(async (req) => ({ request: await own(req, await tables.keep(req.user, req.params.id, req.body || {}, { deviceZone: deviceZone(req) })) })));

/** The signed-in person acting for the café; answers the refusal itself. { stop }: whether they may turn requests off. */
async function acting(req, res) {
  let last = null;
  for (const permission of tables.PERMISSIONS) {
    // eslint-disable-next-line no-await-in-loop -- two at most
    last = await actingForBusiness({ businessUserId: req.params.businessId, actorUserId: req.user.id, permission });
    if (last.ok) return { stop: (await checkBusinessPermission(req.params.businessId, req.user.id, 'catalog.manage', { throwOnError: true })).hasAccess === true };
    if (last.code !== 'not_allowed') break;
  }
  res.status(last.status).json({ error: last.error, code: last.status === 404 ? 'NOT_FOUND' : last.code });
  return null;
}

businessRouter.get('/:businessId/table-requests', privateAnswer, verifyToken, limiter('tables-list', 120), async (req, res) => {
  try {
    const may = await acting(req, res);
    if (may) res.json(await tables.listForCafe(req.params.businessId, { may }));
  } catch (err) {
    await refused(res, err, async () => null, 'Table requests error');
  }
});

businessRouter.post('/:businessId/table-requests/:requestId/answer', privateAnswer, verifyToken, limiter('tables-cafe', 60), async (req, res) => {
  let may = null;
  const view = async (row) => (await tables.viewsForCafe([row], { may }))[0] || null;
  try {
    may = await acting(req, res);
    if (!may) return;
    const row = await tables.answer(req.params.businessId, req.params.requestId, req.user.id, req.body || {}, { mayStop: may.stop });
    // Their no takes it off their list: what the person was told is said beside it.
    res.json({ request: await view(row), ...(await tables.noteAfterNo(row)) });
  } catch (err) {
    await refused(res, err, view, 'Table answer error');
  }
});

module.exports = { personRouter, businessRouter };
