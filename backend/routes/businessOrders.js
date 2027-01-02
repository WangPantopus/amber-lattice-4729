'use strict';

/**
 * Storefront orders (Wave D). Two routers:
 *
 * businessRouter, mounted at /api/businesses before the business routes:
 *   GET   /:businessId/pickup-slots                   the later pickup times the business offers (anyone; public, cached 30 s)
 *   POST  /:businessId/orders/preview                 the server's price of a bag (anyone); with `apply_loyalty_reward`,
 *                                                     `gift_card_id` or `gift_card_code` (Phase C1) also on create
 *   POST  /:businessId/orders                         place an order (signed in, or a guest paying by card)
 *   GET   /:businessId/orders                         the business's queue (orders.manage)
 *   GET   /:businessId/pickup-day                     one pickup day counted, ?day=2026-12-27 (orders.manage)
 *   GET   /:businessId/orders/:orderId                one order (orders.manage)
 *   POST  /:businessId/orders/:orderId/accept         { prep_minutes? }
 *   POST  /:businessId/orders/:orderId/status         { status: preparing | ready | completed | no_show }
 *   POST  /:businessId/orders/:orderId/hand-over      { code }: the four digits the customer says (orders.manage)
 *   POST  /:businessId/orders/:orderId/counter-payment { paid }: money taken at the counter, or taken off again (orders.manage)
 *   POST  /:businessId/orders/:orderId/delivery       { step: leave | hand_on | back | done, seen, by?, why?, how? } (orders.manage)
 *   GET   /:businessId/delivery-people                who on the team can bring an order (orders.manage)
 *   POST  /:businessId/orders/:orderId/address        where it goes, on a tap, while it is being brought; each look is noted (orders.manage)
 *   POST  /:businessId/orders/:orderId/left-out       { items: [{ id, quantity }], client_request_id, seen_left_out, preview? }: not in it, its money goes back (orders.manage and finance.manage)
 *   POST  /:businessId/orders/:orderId/decline        { reason, note?, sold_out_item_ids? }
 *   POST  /:businessId/orders/:orderId/refund         { amount_cents?, reason?, note?, client_request_id, ask_id? } (finance.manage)
 *   POST  /:businessId/orders/:orderId/refund-ask/decline  { note? }: "We can't refund this" (finance.manage)
 *   GET   /:businessId/commerce-settings              the ordering settings (orders.manage or catalog.edit)
 *   POST  /:businessId/orders/:orderId/return/answer  { id, yes, note }: a return (finance.manage); /return/photo its picture, /return/came-back { id, client_request_id, condition, restock, amount_cents, note }
 *   POST  /:businessId/catalog/items/returnable       { add, remove }: which items can be sent back (catalog.edit)
 *   PATCH /:businessId/commerce-settings              change them (catalog.manage; see services/businessCommerce/settings.js)
 *   GET   /:businessId/commerce-settings/delivery-example   one example order with delivery settings not saved yet
 *   GET   /:businessId/commerce-settings/shipping-example   the same with its shipping settings
 *   POST  /:businessId/catalog/items/orderable        let people order these items: { item_ids } (catalog.edit)
 *   PATCH /:businessId/catalog/items/:itemId/stock    { in_stock, stock_quantity? } (orders.manage or catalog.edit)
 *   GET   /:businessId/catalog/items/:itemId/batch    its batch, what was ordered of it, and what customers see (catalog.edit)
 *   POST  /:businessId/catalog/items/:itemId/batch    offers one, changes it or offers it again; { preview: true } only looks (catalog.edit)
 *   DELETE /:businessId/catalog/items/:itemId/batch   takes it back; ?ordinary=1 sells the item every day again (catalog.edit)
 *   GET   /:businessId/catalog/items/:itemId/batch/results  what became of it, beside its earlier times (catalog.edit; money with finance.view)
 *
 * buyerRouter, mounted at /api/orders:
 *   GET   /mine                                       the signed-in buyer's orders
 *   POST  /guest-receipt                              { guest_receipt_token, guest_proof? }: a guest's order by its token
 *   POST  /guest-proof/send                           { guest_receipt_token }: six digits to the email it was ordered with
 *   POST  /guest-proof/check                          { guest_receipt_token, code }: { guest_proof, guest_proof_expires_at, order }
 *   POST  /link-again                                 { email }: the links to that address's orders, by email; the answer is always the same
 *   GET   /:orderId                                   one order (the buyer, or a guest by their token)
 *   POST  /:orderId/confirm-auth                      the card sheet closed: the order is sent once Stripe says authorized
 *   POST  /:orderId/cancel                            the buyer calls it off, before it is accepted
 *   POST  /:orderId/pickup-code                       a new pickup code; the one before stops working
 *   GET   /:orderId/address                           where it goes, for its proven buyer, while it is kept
 *   GET   /:orderId/delivery-photo                    the photo it was left at the door with, when and where, for its proven buyer
 *   GET   /:orderId/delivery-seal                     the photo of what was packed and its seal, once it is delivered, for its proven buyer
 *   PUT   /:orderId/address                           { recipient, street, unit?, city, state, zip, phone?, way_in? }: put right while it isn't on its way
 *   POST  /:orderId/here                              { word }: at the car, for an order that is brought out
 *   POST  /:orderId/not-here                          tapped too early
 *   POST  /:orderId/help                              { reason, words?, items?, ask }: asks for the money back, or only tells the shop
 *   DELETE /:orderId/help                             takes that request back, until the shop has answered
 *   GET|POST|DELETE /:orderId/reorder-reminder        "Remind me to order this again": read, set or change, end; POST …/skip, /pause, /resume
 *   GET   /reorder-reminders                          the person's own list of them
 *
 * A guest sends their receipt token as body `guest_receipt_token` or header X-Guest-Receipt-Token; it is never logged
 * and never read from a query string. The token alone answers an outline with `needs_proof`: the shop and how far the order is.
 * The rest needs the proof as well, as body `guest_proof` or header X-Guest-Proof (services/guestProof.js). Every answer is private (no-store, noindex) but the pickup times, which are
 * the same for everyone.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const logger = require('../utils/logger');
const { financialWriteLimiter } = require('../middleware/rateLimiter');
const { clientIpKey } = require('../utils/clientIpKey');
const { isStripeFault } = require('../services/businessMoney/shared');
const { checkBusinessPermission, getBusinessPrimaryOwnerId } = require('../utils/businessPermissions');
const { actingForBusiness, audit } = require('../services/businessActing');
const guestCheckout = require('../services/guestCheckout');
const guestProof = require('../services/guestProof');
const orders = require('../services/businessCommerce/orders');
const settingsOf = require('../services/businessCommerce/settings');
const delivery = require('../services/businessCommerce/delivery');
const orderableItems = require('../services/businessCommerce/orderableItems');
const pickupSlots = require('../services/businessCommerce/pickupSlots');
const giftCards = require('../services/businessCommerce/giftCards');
const { dueOf } = require('../services/businessCommerce/orderTender');
const orderHelp = require('../services/businessCommerce/orderHelp');
const orderReturns = require('../services/businessCommerce/orderReturns');
const returnRules = require('../services/businessCommerce/returnRules');
const shipping = require('../services/businessCommerce/shipping');
const deliverySteps = require('../services/businessCommerce/deliverySteps');
const shippingSteps = require('../services/businessCommerce/shippingSteps');
const deliveryProof = require('../services/businessCommerce/deliveryProof');
const deliverySeal = require('../services/businessCommerce/deliverySeal');
const orderAddress = require('../services/businessCommerce/orderAddress');
const orderReminders = require('../services/ai/orderReminders');
const catalogItems = require('../services/businessCatalogItems');
const batches = require('../services/businessCommerce/batch');

const businessRouter = express.Router();
const buyerRouter = express.Router();

const privateAnswer = (req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  next();
};
buyerRouter.use(privateAnswer);

const NOT_FOUND = { error: 'Not found', code: 'NOT_FOUND' };

function sendError(res, err, logLine) {
  if (err?.statusCode && err.statusCode < 500 && !isStripeFault(err)) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code || 'VALIDATION', ...(err.field ? { field: err.field } : {}),
      ...(err.details ? { details: err.details } : {}) });
  }
  if ((err?.statusCode === 503 || err?.status === 503) && !isStripeFault(err)) {
    return res.status(503).json({ error: err.message || "We couldn't do that right now. Please try again.", code: err.code || 'UNAVAILABLE' });
  }
  logger.error(logLine, { error: err?.message });
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL_ERROR' });
}

/** A refusal of a request for help carries the order as it stands (14-ordering-contract.md, 7.3); anything unexpected is "try again". */
async function refusedHelp(res, err, view) {
  const known = err?.statusCode && err.code;
  if (!known) logger.error('Order help error', { error: err?.message });
  const order = await view().catch(() => null);
  return res.status(known ? err.statusCode : 503).json({ error: known ? err.message : "That didn't send. Try again.",
    code: known ? err.code : 'HELP_UNAVAILABLE', ...(err?.confirm ? { confirm: err.confirm } : {}), ...(err?.refundedSince ? { refunded_since: err.refundedSince } : {}), ...(order ? { order } : {}) });
}

/** A sign-in that couldn't be checked is never taken for "signed out": the buyer would be treated as a guest. */
function knownViewer(req, res, next) {
  return optionalAuth(req, res, () => {
    if (!req.user && req.authUnavailable) {
      return res.status(503).json({ error: "We couldn't check your sign-in. Please try again in a moment.", code: 'UNAVAILABLE' });
    }
    return next();
  });
}

/** Placing an order: as any payment write for a signed-in buyer; by network for a guest. */
const createLimiter = (req, res, next) => (req.user ? financialWriteLimiter : guestCheckout.guestStartLimiter)(req, res, next);
const tokenLimiter = (req, res, next) => (req.user ? financialWriteLimiter : guestCheckout.guestTokenLimiter)(req, res, next);
const previewLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: (req) => (req.user ? 120 : 40),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `order-preview:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED' },
});

/** Whether this reader may see what a gift card paid of an order (Phase C1; the key is absent otherwise). Never throws. */
const giftView = async (req) => ({ giftCards: await giftCards.enabledFor(req.user || null) });
/** The same for the buyer's own views, which also say who is looking (orderHelp.js). */
const buyerSees = async (req) => ({ ...await giftView(req), viewerId: req.user?.id || null });
// A gift-card code is typed by hand: thirty a minute for one person (or network), over preview and create, as for a
// coupon code; a person's wrong codes are counted on top of that (giftCards.tooManyWrong).
const giftCodeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: (req) => !req.body?.gift_card_code,
  keyGenerator: (req) => `gift-card-code:${req.user?.id || clientIpKey(req)}`,
  message: { error: 'Too many tries. Please wait a minute and try again.', code: 'RATE_LIMITED' },
});

const guestTokenOf = (req) => {
  const sent = req.body?.guest_receipt_token || req.get('X-Guest-Receipt-Token');
  return typeof sent === 'string' ? sent : null;
};

const proofOf = (req) => {
  const sent = req.body?.guest_proof || req.get('X-Guest-Proof');
  return typeof sent === 'string' ? sent : null;
};

// ── Buyers, at a business ────────────────────────────────────

// The longest an item may take to prepare (services/businessCommerce/storefront.js).
const PREP_MINUTES_MAX = 240;

const slotsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `pickup-slots:${clientIpKey(req)}`,
  message: { error: 'Too many requests. Please try again shortly.', code: 'RATE_LIMITED' },
});

// The same answer for everyone who asks the same thing, kept for 30 seconds (services/businessCommerce/pickupSlots.js)
// as in the caller's cache. `prep_minutes`: what the bag takes to prepare (a preview's estimated_prep_minutes), so
// no time is offered that the order would be refused as too soon; without it, the business's usual. `items`: what is in the bag, ids with commas
// between, for a bag with a batch in it (services/businessCommerce/batch.js).
businessRouter.get('/:businessId/pickup-slots', slotsLimiter, async (req, res) => {
  try {
    const sentDays = Number(req.query.days);
    const days = Number.isSafeInteger(sentDays) && sentDays >= 1 && sentDays <= settingsOf.SCHEDULE_DAYS_MAX ? sentDays : null;
    const locationId = typeof req.query.location_id === 'string' && req.query.location_id ? req.query.location_id : null;
    const sentPrep = typeof req.query.prep_minutes === 'string' && /^\d{1,3}$/.test(req.query.prep_minutes) ? Number(req.query.prep_minutes) : 0;
    const prepMinutes = sentPrep >= 1 && sentPrep <= PREP_MINUTES_MAX ? sentPrep : null;
    const { error: badItems, value: itemIds } = catalogItems.itemIds.max(40).validate(typeof req.query.items === 'string' && req.query.items ? [...new Set(req.query.items.toLowerCase().split(','))].sort() : undefined);
    if (badItems) return res.status(400).json({ error: 'These items could not be read.', code: 'VALIDATION', field: 'items' });
    const read = () => orders.pickupSlots(req.params.businessId, { locationId, days, prepMinutes, itemIds: itemIds || [] });
    // For a bag it is never kept: its batch may be over, or sold out, in the next second.
    const body = itemIds ? await read() : await pickupSlots.keptList(req.params.businessId, `${String(locationId || '').toLowerCase()}:${days || ''}:${prepMinutes || ''}`, read);
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', itemIds ? 'no-store' : 'public, max-age=30');
    res.json(body);
  } catch (err) {
    res.set('Cache-Control', 'no-store');
    sendError(res, err, 'Pickup slots error');
  }
});

businessRouter.post('/:businessId/orders/preview', privateAnswer, knownViewer, previewLimiter, giftCodeLimiter, async (req, res) => {
  try {
    const answer = await orders.preview(req.params.businessId, req.body || {}, req.user ? { id: req.user.id } : null, { network: clientIpKey(req) });
    res.json(answer);
    // The order page was opened with something in the bag: counted, never waited for (mailCampaigns/activity).
    void require('../services/mailCampaigns/activity').checkoutStarted({
      businessUserId: req.params.businessId, viewerId: req.user?.id || null, viewerKey: `${clientIpKey(req)}:${req.get('user-agent') || ''}`,
      via: 'order', subtotalCents: Number(answer?.subtotal_cents) || null, deliveryId: answer?.coupon?.applied ? answer.coupon.offer_delivery_id || null : null,
    });
  } catch (err) {
    sendError(res, err, 'Order preview error');
  }
});

businessRouter.post('/:businessId/orders', privateAnswer, knownViewer, createLimiter, giftCodeLimiter, async (req, res) => {
  try {
    const made = await orders.create(req.params.businessId, req.body || {}, req.user ? { id: req.user.id } : null, { network: clientIpKey(req) });
    res.status(made.status).json(made.body);
  } catch (err) {
    sendError(res, err, 'Order create error');
  }
});

// ── The business's team ──────────────────────────────────────

/** The signed-in person acting for the business with `permission` (or any of several); answers the refusal itself. */
async function actingFor(req, res, permission) {
  const wanted = Array.isArray(permission) ? permission : [permission];
  let last = null;
  for (const one of wanted) {
    last = await actingForBusiness({ businessUserId: req.params.businessId, actorUserId: req.user.id, permission: one });
    if (last.ok) return last;
    if (last.code !== 'not_allowed') break;
  }
  res.status(last.status).json({ error: last.error, code: last.status === 404 ? 'NOT_FOUND' : last.code });
  return null;
}

const has = async (req, permission) => (await checkBusinessPermission(req.params.businessId, req.user.id, permission, { throwOnError: true })).hasAccess === true;

/** What this member of the team may see and do with orders and the ordering settings. */
async function permsOf(req) {
  const [manage, refund, finance, catalog, primaryOwner] = await Promise.all([
    has(req, 'orders.manage'), has(req, 'finance.manage'), has(req, 'finance.view'), has(req, 'catalog.manage'),
    getBusinessPrimaryOwnerId(req.params.businessId).catch(() => null),
  ]);
  // `payouts`: may set up the business's payout account (requirePrimaryOwner, routes/businesses.js).
  return { manage, refund, finance, payouts: refund && primaryOwner === req.user.id, settings: { manage: catalog, money: refund, pause: manage } };
}

async function teamOrder(req, res) {
  const order = await orders.orderOfBusiness(req.params.businessId, req.params.orderId);
  if (!order) res.status(404).json(NOT_FOUND);
  return order;
}

businessRouter.get('/:businessId/orders', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    res.json(await orders.listForBusiness(req.params.businessId, { status: req.query.status || 'active', cursor: req.query.cursor, limit: req.query.limit },
      await permsOf(req), await giftView(req)));
  } catch (err) {
    sendError(res, err, 'Order queue error');
  }
});

// One pickup day counted: what was picked up and who came back since (services/businessCommerce/pickupDay.js).
businessRouter.get('/:businessId/pickup-day', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    res.json(await require('../services/businessCommerce/pickupDay').read(req.params.businessId, req.query.day ? String(req.query.day) : null));
  } catch (err) {
    sendError(res, err, 'Pickup day error');
  }
});

businessRouter.get('/:businessId/orders/:orderId', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    res.json({ order: await orders.viewForBusiness(order, await permsOf(req), await giftView(req)) });
  } catch (err) {
    sendError(res, err, 'Order read error');
  }
});

businessRouter.post('/:businessId/orders/:orderId/accept', privateAnswer, verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const prep = req.body?.prep_minutes;
    const now = await orders.accept(order, { actorId: req.user.id, prepMinutes: prep === undefined || prep === null ? null : Number(prep) });
    res.json({ order: await orders.viewForBusiness(now, await permsOf(req), await giftView(req)) });
  } catch (err) {
    sendError(res, err, 'Order accept error');
  }
});

businessRouter.post('/:businessId/orders/:orderId/status', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const now = await orders.updateStatus(order, req.body?.status, { actorId: req.user.id });
    const view = await orders.viewForBusiness(now, await permsOf(req), await giftView(req));
    res.json({ order: view, show_stripe_unlock_prompt: view.show_stripe_unlock_prompt });
  } catch (err) {
    sendError(res, err, 'Order status error');
  }
});

// Both answer the order as it then stands; a refusal about the code or the money carries `details` for the ticket.
const atTheCounter = (path, act, line) => businessRouter.post(`/:businessId/orders/:orderId/${path}`, privateAnswer, verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const view = await orders.viewForBusiness(await act(order, req.body || {}, { actorId: req.user.id }), await permsOf(req), await giftView(req));
    res.json({ order: view, show_stripe_unlock_prompt: view.show_stripe_unlock_prompt });
  } catch (err) {
    sendError(res, err, line);
  }
});
atTheCounter('hand-over', (order, body, by) => orders.handOver(order, body.code, by), 'Order handover error');
atTheCounter('counter-payment', (order, body, by) => orders.counterPayment(order, body.paid, by), 'Counter payment error');

// ── An order the shop brings (services/businessCommerce/deliverySteps.js) ──
// A step that comes too late carries the order as it stands, so the screen shows what a colleague did.
const stepRoute = (act) => async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const view = async (one) => orders.viewForBusiness(one, await permsOf(req), await giftView(req));
    try {
      res.json({ order: await view(await act(order, req.body || {}, { actorId: req.user.id })) });
    } catch (err) {
      if (!['DELIVERY_MOVED_ON', 'SHIPPING_MOVED_ON', 'ORDER_ALREADY_CLOSED'].includes(err.code)) throw err;
      const now = await orders.readOrder(order.id).then((one) => (one ? view(one) : null)).catch(() => null);
      res.status(err.statusCode).json({ error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}), ...(now ? { order: now } : {}) });
    }
  } catch (err) {
    sendError(res, err, 'Order delivery error');
  }
};
businessRouter.post('/:businessId/orders/:orderId/delivery', privateAnswer, verifyToken, financialWriteLimiter, stepRoute(deliverySteps.move));
// One the shop ships: { step: ship | number | said | back | lost, seen, carrier?, number?, why? } (services/businessCommerce/shippingSteps.js).
businessRouter.post('/:businessId/orders/:orderId/shipping', privateAnswer, verifyToken, financialWriteLimiter, stepRoute(shippingSteps.move));

// The photo of a delivery left at the door (services/businessCommerce/deliveryProof.js): kept while it is on its way, then said with the step "done".
const proofUpload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 8 } }).single('photo');
const onePhoto = (req, res, next) => proofUpload(req, res, (err) => (err ? res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'This photo is too large.' : 'Send one photo.', code: 'VALIDATION' }) : next()));
businessRouter.post('/:businessId/orders/:orderId/delivery-photo', privateAnswer, verifyToken, financialWriteLimiter, onePhoto, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const now = await deliveryProof.keep(order, req.body || {}, req.file?.buffer);
    res.json({ order: await orders.viewForBusiness(now, await permsOf(req), await giftView(req)) });
  } catch (err) {
    sendError(res, err, 'Delivery photo error');
  }
});
businessRouter.get('/:businessId/orders/:orderId/delivery-photo', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    res.json(await deliveryProof.forShop(order));
  } catch (err) {
    sendError(res, err, 'Delivery photo error');
  }
});

// The photo of the packed order and its seal (services/businessCommerce/deliverySeal.js), for a shop that seals what it brings.
businessRouter.post('/:businessId/orders/:orderId/delivery-seal', privateAnswer, verifyToken, financialWriteLimiter, onePhoto, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const now = await deliverySeal.keep(order, req.body || {}, req.file?.buffer, { actorId: req.user.id });
    res.json({ order: await orders.viewForBusiness(now, await permsOf(req), await giftView(req)) });
  } catch (err) {
    sendError(res, err, 'Delivery seal error');
  }
});
// With what was reported missing; the counts beside it only for whoever may manage this shop's money, asked anew.
businessRouter.get('/:businessId/orders/:orderId/delivery-seal', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    res.json(await deliverySeal.forShop(order, { readerId: req.user.id }));
  } catch (err) {
    sendError(res, err, 'Delivery seal error');
  }
});

businessRouter.get('/:businessId/delivery-people', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    res.json({ people: await deliverySteps.people(req.params.businessId, req.user.id) });
  } catch (err) {
    sendError(res, err, 'Delivery people error');
  }
});

// A POST, as it writes who looked. The address is in this one answer and in no other.
businessRouter.post('/:businessId/orders/:orderId/address', privateAnswer, verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    res.json(await orderAddress.forShop(order.id, { businessUserId: req.params.businessId, userId: req.user.id }));
  } catch (err) {
    sendError(res, err, 'Order address error');
  }
});

businessRouter.post('/:businessId/orders/:orderId/left-out', privateAnswer, verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage')) || !(await actingFor(req, res, 'finance.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const done = await deliverySteps.leaveOut(order, req.body || {}, { actorId: req.user.id, ...(await giftView(req)) });
    res.json({ order: await orders.viewForBusiness(done.order, await permsOf(req), await giftView(req)), refund: done.refund });
  } catch (err) {
    sendError(res, err, 'Order left out error');
  }
});

businessRouter.post('/:businessId/orders/:orderId/decline', privateAnswer, verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'orders.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const perms = await permsOf(req);
    const now = await orders.decline(order, { reason: req.body?.reason, note: req.body?.note || null, soldOutItemIds: req.body?.sold_out_item_ids || null,
      actorId: req.user.id, canRefund: perms.refund });
    res.json({ order: await orders.viewForBusiness(now, perms, await giftView(req)) });
  } catch (err) {
    sendError(res, err, 'Order decline error');
  }
});

businessRouter.post('/:businessId/orders/:orderId/refund', privateAnswer, verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const amount = req.body?.amount_cents;
    let done;
    try {
      done = await orders.refund(order, { amountCents: amount === undefined || amount === null ? null : Number(amount), reason: req.body?.reason || null,
        note: req.body?.note || null, clientRequestId: req.body?.client_request_id, actorId: req.user.id, askId: req.body?.ask_id || null,
        expectedRefundedCents: req.body?.expected_refunded_cents ?? null, giveRewardBack: req.body?.give_reward_back === true, ...(await giftView(req)) });
    } catch (err) {
      // The request it started from is gone, or was answered, or more was refunded since: the order as it stands goes along.
      const asked = req.body?.ask_id && ['ASK_GONE', 'ALREADY_ANSWERED', 'REFUND_IN_PROGRESS', 'CANT_REFUND'].includes(err.code);
      if (!asked && err.code !== 'REFUND_STATE_CHANGED') throw err;
      // Who refunded meanwhile, and how much. Not when this very refund has gone out in part: its sentence says that.
      if (err.code === 'REFUND_STATE_CHANGED' && !err.partly) err.refundedSince = await orders.refundedSince(order, { expected: Number(req.body.expected_refunded_cents), readerId: req.user.id });
      return await refusedHelp(res, err, async () => orders.viewForBusiness(order, await permsOf(req), await giftView(req)));
    }
    res.json({ order: await orders.viewForBusiness(done.order, await permsOf(req), await giftView(req)), refund: done.refund });
  } catch (err) {
    sendError(res, err, 'Order refund error');
  }
});

// "We can't refund this", to a customer who asked for their money back (services/businessCommerce/orderHelp.js). Every
// answer carries the order as it stands, a refusal too.
businessRouter.post('/:businessId/orders/:orderId/refund-ask/decline', privateAnswer, verifyToken, financialWriteLimiter, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const view = async () => orders.viewForBusiness(order, await permsOf(req), await giftView(req));
    try {
      await orderHelp.decline(order, { note: req.body?.note, actorId: req.user.id });
    } catch (err) {
      return await refusedHelp(res, err, view);
    }
    res.json({ order: await view() });
  } catch (err) {
    sendError(res, err, 'Refund answer error');
  }
});

// ── Something sent back (services/businessCommerce/orderReturns.js; docs/product/buying-journey/returns) ──

/** What the shop does about a return: for who may refund. Every answer carries the order as it stands, a refusal too. */
const returnRoute = (act) => async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    const order = await teamOrder(req, res);
    if (!order) return;
    const view = async () => orders.viewForBusiness(await orders.readOrder(order.id) || order, await permsOf(req), await giftView(req));
    try {
      await act(order, req);
    } catch (err) {
      return await refusedHelp(res, err, view);
    }
    res.json({ order: await view() });
  } catch (err) {
    sendError(res, err, 'Return error');
  }
};
businessRouter.post('/:businessId/orders/:orderId/return/answer', privateAnswer, verifyToken, financialWriteLimiter,
  returnRoute((order, req) => orderReturns.answer(order, { id: req.body?.id, yes: req.body?.yes, note: req.body?.note, actorId: req.user.id })));
businessRouter.post('/:businessId/orders/:orderId/return/photo', privateAnswer, verifyToken, financialWriteLimiter, onePhoto,
  returnRoute((order, req) => orderReturns.addPhoto(order, { id: req.body?.id, buffer: req.file?.buffer })));
businessRouter.post('/:businessId/orders/:orderId/return/came-back', privateAnswer, verifyToken, financialWriteLimiter,
  returnRoute((order, req) => orderReturns.cameBack(order, req.body, { actorId: req.user.id })));
businessRouter.get('/:businessId/orders/:orderId/return/photo', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'finance.manage'))) return;
    const order = await teamOrder(req, res);
    if (order) res.json(await orderReturns.photo(order));
  } catch (err) {
    sendError(res, err, 'Return photo error');
  }
});

/** The shop's own delivery as this member of its team sees it. */
async function ownDelivery(req, stored) {
  const { businessId } = req.params;
  const [items, mayChoose] = await Promise.all([orderableItems.brought(businessId), has(req, 'catalog.edit')]);
  return delivery.teamView(businessId, stored, { items, mayChoose });
}

/** And its shipping. */
async function ownShipping(req, stored) {
  const { businessId } = req.params;
  const [items, mayChoose] = await Promise.all([orderableItems.shipped(businessId), has(req, 'catalog.edit')]);
  return shipping.teamView(businessId, stored, { items, mayChoose });
}

businessRouter.get('/:businessId/commerce-settings', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, ['orders.manage', 'catalog.edit']))) return;
    const [read, perms] = await Promise.all([settingsOf.read(req.params.businessId), permsOf(req)]);
    const [view, own, ships, sendsBack, note] = await Promise.all([
      orderableItems.withCounts(req.params.businessId, settingsOf.teamView(read.settings, { payoutReady: read.payoutReady, perms: perms.settings })),
      // Its own delivery. The settings open without it.
      ownDelivery(req, read.profile?.commerce_settings)
        .catch((err) => { logger.warn('Delivery settings not read', { businessId: req.params.businessId, error: err.message }); return null; }),
      ownShipping(req, read.profile?.commerce_settings)
        .catch((err) => { logger.warn('Shipping settings not read', { businessId: req.params.businessId, error: err.message }); return null; }),
      // What it takes back.
      returnRules.teamView(req.params.businessId, read.profile?.commerce_settings)
        .catch((err) => { logger.warn('Return settings not read', { businessId: req.params.businessId, error: err.message }); return null; }),
      // What its gift cards still hold, read before card orders are turned off. The settings open without it.
      perms.settings.manage ? giftCards.openNote(req.params.businessId, { amount: Boolean(perms.settings.money) })
        .catch((err) => { logger.warn('Open gift cards not read', { businessId: req.params.businessId, error: err.message }); return null; }) : null,
    ]);
    res.json({ commerce_settings: { ...view, ...(own ? { delivery: own } : {}), ...(ships ? { shipping: ships } : {}), ...(sendsBack ? { returns: sendsBack } : {}), ...(note ? { gift_cards_note: note } : {}) } });
  } catch (err) {
    sendError(res, err, 'Commerce settings read error');
  }
});

businessRouter.patch('/:businessId/commerce-settings', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, ['catalog.manage', 'orders.manage']))) return;
    const perms = await permsOf(req);
    const saved = await settingsOf.patch(req.params.businessId, req.body, perms.settings);
    if (saved.changed.length) {
      // The pickup times kept above were worked out from the settings as they were.
      pickupSlots.forget(req.params.businessId);
      // The keys that changed, never their values: one of them is a phone number.
      await audit({ businessUserId: req.params.businessId, actorUserId: req.user.id, action: 'commerce.settings_update', targetType: 'BusinessProfile',
        targetId: req.params.businessId, metadata: { changed: saved.changed } }).catch(() => null);
    }
    const view = await orderableItems.withCounts(req.params.businessId, settingsOf.teamView(saved.settings, { payoutReady: saved.payoutReady, perms: perms.settings }));
    res.json({ commerce_settings: { ...view, ...(req.body.delivery === undefined ? {} : { delivery: await ownDelivery(req, saved.stored) }),
      ...(req.body.shipping === undefined ? {} : { shipping: await ownShipping(req, saved.stored) }) } });
  } catch (err) {
    sendError(res, err, 'Commerce settings update error');
  }
});

// "Try it on an order": what one example order would cost a customer and leave the shop, with delivery settings not saved yet. A read, asked again
// at each pause in typing: whole cents, or "none" for no free line and no smallest order.
// Shipping has no smallest order.
for (const way of ['delivery', 'shipping']) businessRouter.get(`/:businessId/commerce-settings/${way}-example`, privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, ['orders.manage', 'catalog.edit']))) return;
    const cents = (key) => (req.query[key] === 'none' ? null : /^\d{1,9}$/.test(req.query[key]) ? Number(req.query[key]) : undefined);
    const [perms, { settings }] = await Promise.all([permsOf(req), settingsOf.read(req.params.businessId)]);
    res.json({ example: await delivery.example({
      businessUserId: req.params.businessId, settings: { fee_cents: cents('fee_cents'), free_from_cents: cents('free_from_cents'), min_order_cents: way === 'shipping' ? null : cents('min_order_cents') }, way,
      taxBps: settings.tax_rate_bps, withOffer: req.query.with_offer !== '0', keeps: perms.finance || perms.refund,
    }) });
  } catch (err) {
    sendError(res, err, 'Delivery example error');
  }
});

// "6 items can't be ordered yet": the team saw which, and tapped. Answers how many were turned on, and the settings after.
businessRouter.post('/:businessId/catalog/items/orderable', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'catalog.edit'))) return;
    const { businessId } = req.params;
    const { error, value } = catalogItems.itemIds.required().validate(req.body?.item_ids);
    if (error) return res.status(400).json({ error: 'Choose the items people can order.', code: 'VALIDATION', field: 'item_ids' });
    const updated = await orderableItems.turnOn(businessId, value);
    if (updated) {
      await audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'bulk_update_catalog', targetType: 'BusinessCatalogItem',
        targetId: null, metadata: { count: updated, changes: { is_orderable: true } } }).catch(() => null);
    }
    const [read, perms] = await Promise.all([settingsOf.read(businessId), permsOf(req)]);
    res.json({ updated, commerce_settings: await orderableItems.withCounts(businessId,
      settingsOf.teamView(read.settings, { payoutReady: read.payoutReady, perms: perms.settings })) });
  } catch (err) {
    sendError(res, err, 'Orderable items error');
  }
});

// Which items the shop brings itself, and which it ships: `add` from now on, `remove` not any more. It says nothing of whether the shop does either at all.
for (const [key, way, words] of [['brought', undefined, 'bring'], ['shipped', orderableItems.SHIPPING, 'ship']]) {
  businessRouter.post(`/:businessId/catalog/items/${key}`, privateAnswer, verifyToken, async (req, res) => {
    try {
      if (!(await actingFor(req, res, 'catalog.edit'))) return;
      const { businessId } = req.params;
      const [add, remove] = ['add', 'remove'].map((one) => catalogItems.itemIds.min(0).default([]).validate(req.body?.[one]));
      if (add.error || remove.error || !(add.value.length + remove.value.length)) {
        return res.status(400).json({ error: `Choose the items you ${words}.`, code: 'VALIDATION', field: add.error ? 'add' : 'remove' });
      }
      if (add.value.some((id) => remove.value.includes(id))) return res.status(400).json({ error: 'Choose each item once.', code: 'VALIDATION', field: 'add' });
      const updated = await orderableItems.setBrought(businessId, add.value, true, way) + await orderableItems.setBrought(businessId, remove.value, false, way);
      if (updated) {
        await audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'bulk_update_catalog', targetType: 'BusinessCatalogItem',
          targetId: null, metadata: { count: updated, changes: { [key]: true } } }).catch(() => null);
      }
      res.json({ updated, items: await orderableItems[key](businessId) });
    } catch (err) {
      sendError(res, err, 'Brought items error');
    }
  });
}

// Which items can be sent back where the shop takes things back, and which can't.
businessRouter.post('/:businessId/catalog/items/returnable', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'catalog.edit'))) return;
    const { businessId } = req.params;
    const [add, remove] = ['add', 'remove'].map((one) => catalogItems.itemIds.min(0).default([]).validate(req.body?.[one]));
    if (add.error || remove.error || !(add.value.length + remove.value.length) || add.value.some((id) => remove.value.includes(id))) {
      return res.status(400).json({ error: 'Choose each item once.', code: 'VALIDATION', field: add.error ? 'add' : 'remove' });
    }
    const updated = await returnRules.setItems(businessId, add.value, true) + await returnRules.setItems(businessId, remove.value, false);
    if (updated) {
      await audit({ businessUserId: businessId, actorUserId: req.user.id, action: 'bulk_update_catalog', targetType: 'BusinessCatalogItem',
        targetId: null, metadata: { count: updated, changes: { returnable: true } } }).catch(() => null);
    }
    res.json({ updated, returns: await returnRules.teamView(businessId, (await settingsOf.read(businessId)).profile?.commerce_settings) });
  } catch (err) {
    sendError(res, err, 'Returnable items error');
  }
});

// What one of a big item costs to ship besides the shop's fee: { big_item_cents } or null. It decides what somebody is charged, so finance.manage too.
businessRouter.patch('/:businessId/catalog/items/:itemId/big-item', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, 'catalog.edit')) || !(await actingFor(req, res, 'finance.manage'))) return;
    const cents = req.body?.big_item_cents ?? null;
    if (!/^[0-9a-f-]{36}$/i.test(req.params.itemId) || !(await orderableItems.setBigItem(req.params.businessId, req.params.itemId, cents))) return res.status(404).json(NOT_FOUND);
    await audit({ businessUserId: req.params.businessId, actorUserId: req.user.id, action: 'update_catalog_item', targetType: 'BusinessCatalogItem', targetId: req.params.itemId,
      metadata: { changes: { big_item_cents: cents } } }).catch(() => null);
    res.json({ big_item_cents: cents });
  } catch (err) {
    sendError(res, err, 'Big item error');
  }
});

businessRouter.patch('/:businessId/catalog/items/:itemId/stock', privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, ['orders.manage', 'catalog.edit']))) return;
    res.json({ item: await orders.quickStockToggle(req.params.businessId, req.params.itemId, req.body || {}, req.user.id) });
  } catch (err) {
    sendError(res, err, 'Stock toggle error');
  }
});

const batchRoute = (run, status = 200) => [privateAnswer, verifyToken, async (req, res) => {
  try {
    if (!(await actingFor(req, res, ['catalog.edit']))) return;
    res.status(status).json(await run(req));
  } catch (err) {
    sendError(res, err, 'Batch error');
  }
}];
businessRouter.get('/:businessId/catalog/items/:itemId/batch', ...batchRoute(({ params }) => batches.read(params.businessId, params.itemId)));
businessRouter.post('/:businessId/catalog/items/:itemId/batch', ...batchRoute(({ params, body, user }) => batches.offer(params.businessId, params.itemId, body, { actorId: user.id })));
businessRouter.get('/:businessId/catalog/items/:itemId/batch/results', ...batchRoute(async (req) => require('../services/businessCommerce/batchResults')
  .read(req.params.businessId, req.params.itemId, { finance: await has(req, 'finance.view') })));
businessRouter.delete('/:businessId/catalog/items/:itemId/batch', ...batchRoute(({ params, query, user }) => batches.takeBack(params.businessId, params.itemId, { ordinary: query.ordinary === '1', actorId: user.id })));

// ── Buyers, their own orders ─────────────────────────────────

buyerRouter.get('/mine', verifyToken, async (req, res) => {
  try {
    res.json(await orders.listMine(req.user.id, { status: req.query.status || 'all', cursor: req.query.cursor, limit: req.query.limit }, await giftView(req)));
  } catch (err) {
    sendError(res, err, 'My orders error');
  }
});

/** Their reminders to order again, all of them (docs/product/order-again-reminder/api.md). */
buyerRouter.get('/reorder-reminders', verifyToken, async (req, res) => {
  try {
    res.json({ limit: orderReminders.LIMIT, reminders: await orderReminders.list(req.user.id) });
  } catch (err) {
    sendError(res, err, 'Order reminders error');
  }
});

buyerRouter.post('/guest-receipt', guestCheckout.guestTokenLimiter, async (req, res) => {
  try {
    const order = await orders.orderOfReceipt(req.body?.guest_receipt_token);
    if (!order) return res.status(404).json(NOT_FOUND);
    if (!guestProof.proven(order, proofOf(req))) {
      return res.json({ order: await orders.outlineForGuest(order), needs_proof: true, claimed: guestCheckout.isClaimed('order', order) });
    }
    res.json({ order: await orders.viewForBuyer(order, await giftView(req)), claimed: false,
      // Saving an order to an account asks for a charged card: one a gift card paid in full is not offered it.
      ...(dueOf(order) > 0 ? guestCheckout.claimTokenFor({ kind: 'order', row: order, proof: proofOf(req) }) : {}) });
  } catch (err) {
    sendError(res, err, 'Guest order receipt error');
  }
});

const linkAgainLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `order-link-again:${clientIpKey(req)}`,
  message: { error: 'Too many tries. Please try again in an hour.', code: 'RATE_LIMITED' },
});

// Someone who ordered without an account and lost the email. The answer never says whether that address has an order.
buyerRouter.post('/link-again', linkAgainLimiter, (req, res) => {
  try {
    res.json(require('../services/businessCommerce/orderLinkAgain').again(req.body || {}));
  } catch (err) {
    sendError(res, err, 'Order link error');
  }
});

// By network, which people share: each order's own limits (guest_order_proof) are the ones that hold a guess back.
const proofLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `guest-proof:${clientIpKey(req)}`,
  message: { error: 'Too many tries. Please wait a few minutes and try again.', code: 'RATE_LIMITED' },
});

buyerRouter.post('/guest-proof/send', proofLimiter, async (req, res) => {
  try {
    const order = await orders.orderOfReceipt(req.body?.guest_receipt_token);
    if (!order) return res.status(404).json(NOT_FOUND);
    res.json(await guestProof.send(order, (await orders.outlineForGuest(order)).business.name));
  } catch (err) {
    sendError(res, err, 'Guest digits error');
  }
});

buyerRouter.post('/guest-proof/check', proofLimiter, async (req, res) => {
  try {
    const order = await orders.orderOfReceipt(req.body?.guest_receipt_token);
    if (!order) return res.status(404).json(NOT_FOUND);
    const made = await guestProof.check(order, req.body?.code);
    res.json({ ...made, order: await orders.viewForBuyer(order, await giftView(req)) });
  } catch (err) {
    sendError(res, err, 'Guest digits check error');
  }
});

/** What this reader may see of an order they may open: all of it, or for a guest without the proof its outline. */
async function buyerAnswer(req, order) {
  if (req.user || guestProof.proven(order, proofOf(req))) return { order: await orders.viewForBuyer(order, await buyerSees(req)) };
  return { order: await orders.outlineForGuest(order), needs_proof: true };
}

/**
 * The buyer's own order, or the one their guest token opens; anything else is "not found". A sign-in that has run out is no answer about the order:
 * 401, so that the app renews it and asks again, where "not found" would take the buyer's own order off the screen.
 */
async function buyerOrder(req, res) {
  const order = await orders.orderOfBuyer(req.params.orderId, { userId: req.user?.id || null, guestToken: guestTokenOf(req) });
  if (!order) {
    const ranOut = !req.user && (req.authRejected || (req.cookies?.pantopus_session === '1' && !req.cookies?.pantopus_access && !req.headers.authorization));
    if (ranOut) res.status(401).json({ error: 'Invalid or expired token', code: 'SESSION_REFRESH_REQUIRED' });
    else res.status(404).json(NOT_FOUND);
  }
  return order;
}

buyerRouter.get('/:orderId', knownViewer, tokenLimiter, async (req, res) => {
  try {
    const order = await buyerOrder(req, res);
    if (!order) return;
    res.json(await buyerAnswer(req, order));
  } catch (err) {
    sendError(res, err, 'Order read error');
  }
});

buyerRouter.post('/:orderId/confirm-auth', knownViewer, tokenLimiter, async (req, res) => {
  try {
    const order = await buyerOrder(req, res);
    if (!order) return;
    res.json(await buyerAnswer(req, await orders.confirmAuth(order)));
  } catch (err) {
    sendError(res, err, 'Order confirm error');
  }
});

buyerRouter.post('/:orderId/cancel', knownViewer, tokenLimiter, async (req, res) => {
  try {
    const order = await buyerOrder(req, res);
    if (!order) return;
    // A checkout that was never finished is its page's to call off; an order that was sent is the proven buyer's.
    if (!req.user && order.status !== 'pending_payment' && !guestProof.proven(order, proofOf(req))) throw guestProof.needed();
    res.json(await buyerAnswer(req, await orders.buyerCancel(order)));
  } catch (err) {
    sendError(res, err, 'Order cancel error');
  }
});

// The code was seen by someone else, or read out wrong: a new one, for the proven buyer only.
buyerRouter.post('/:orderId/pickup-code', knownViewer, tokenLimiter, async (req, res) => {
  try {
    const order = await buyerOrder(req, res);
    if (!order) return;
    if (!req.user && !guestProof.proven(order, proofOf(req))) throw guestProof.needed();
    res.json(await buyerAnswer(req, await orders.newPickupCode(order)));
  } catch (err) {
    sendError(res, err, 'Pickup code error');
  }
});

// Where it goes: for whoever ordered it, signed in or with the proof their email got. The link alone never shows it.
const ownAddress = (act) => async (req, res) => {
  try {
    const order = await buyerOrder(req, res);
    if (!order) return;
    // One ordered without an account and saved to one later: only once its email was proven, as for its receipt (receipts/receiptData.js).
    if (req.user ? order.guest_token_hash && !guestProof.emailProven(order) : !guestProof.proven(order, proofOf(req))) throw guestProof.needed();
    res.json(await act(order, req));
  } catch (err) {
    sendError(res, err, 'Order address error');
  }
};
buyerRouter.get('/:orderId/address', knownViewer, tokenLimiter, ownAddress((order) => orderAddress.forBuyer(order.id, { mine: true })));
buyerRouter.get('/:orderId/delivery-photo', knownViewer, tokenLimiter, ownAddress((order) => deliveryProof.forBuyer(order)));
buyerRouter.get('/:orderId/delivery-seal', knownViewer, tokenLimiter, ownAddress((order) => deliverySeal.forBuyer(order)));
buyerRouter.put('/:orderId/address', knownViewer, tokenLimiter, ownAddress(async (order, req) => {
  await deliverySteps.changeAddress(order, req.body || {});
  return orderAddress.forBuyer(order.id, { mine: true });
}));

// "It arrived", of a parcel: whoever ordered it, signed in or with the proof their email got. The link alone never says it, as the shop's payout starts to count.
buyerRouter.post('/:orderId/arrived', knownViewer, tokenLimiter, async (req, res) => {
  try {
    const order = await buyerOrder(req, res);
    if (!order) return;
    if (!req.user && !guestProof.proven(order, proofOf(req))) throw guestProof.needed();
    res.json(await buyerAnswer(req, await shippingSteps.arrived(order, req.user ? { how: 'buyer', actorId: req.user.id } : { how: 'guest' })));
  } catch (err) {
    sendError(res, err, 'Order arrived error');
  }
});

// "I'm here", at the car (services/businessCommerce/carSide.js): the proven buyer's, as the pickup code is. Taken back when tapped too early.
const hereRoute = (act) => [knownViewer, tokenLimiter, async (req, res) => {
  try {
    const order = await buyerOrder(req, res);
    if (!order) return;
    if (!req.user && !guestProof.proven(order, proofOf(req))) throw guestProof.needed();
    res.json(await buyerAnswer(req, await act(order, req.body)));
  } catch (err) {
    sendError(res, err, 'At the car error');
  }
}];
buyerRouter.post('/:orderId/here', ...hereRoute((order, body) => orders.sayHere(order, body?.word)));
buyerRouter.post('/:orderId/not-here', ...hereRoute((order) => orders.takeBackHere(order)));

// ── "Something was wrong" (services/businessCommerce/orderHelp.js) ──

const helpLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // A try that was refused didn't reach the shop.
  skipFailedRequests: true,
  keyGenerator: (req) => `order-help:${req.user.id}`,
  message: { error: "You've sent a lot of these today. Please try again tomorrow.", code: 'RATE_LIMITED' },
});

/** Their own order, once it can be helped: with the switch off only one that is open can be answered. */
async function helpedOrder(req, res) {
  const order = await orders.orderOfBuyer(req.params.orderId, { userId: req.user.id });
  if (!order || !(await orderHelp.mayUse(order, { fresh: req.method === 'POST' }))) {
    res.status(404).json(NOT_FOUND);
    return null;
  }
  return order;
}

const helpRoute = (act) => async (req, res) => {
  try {
    let order;
    try {
      order = await helpedOrder(req, res);
    } catch (err) {
      return await refusedHelp(res, err, async () => null);
    }
    if (!order) return;
    const view = async () => orders.viewForBuyer(order, await buyerSees(req));
    try {
      await act(order, req.body);
    } catch (err) {
      return await refusedHelp(res, err, view);
    }
    res.json({ order: await view() });
  } catch (err) {
    sendError(res, err, 'Order help error');
  }
};

buyerRouter.post('/:orderId/help', verifyToken, helpLimiter, helpRoute((order, body) => orderHelp.ask(order, body)));
buyerRouter.delete('/:orderId/help', verifyToken, helpRoute((order) => orderHelp.takeBack(order)));

// ── Something sent back (services/businessCommerce/orderReturns.js) ──

const returnLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipFailedRequests: true,
  keyGenerator: (req) => `order-return:${req.user.id}`,
  message: { error: "You've sent a lot of these today. Please try again tomorrow.", code: 'RATE_LIMITED' },
});
/** Only for the person who is signed in and whose order it is. Every answer carries the order as it stands. */
const buyerReturn = (act) => async (req, res) => {
  try {
    const order = await orders.orderOfBuyer(req.params.orderId, { userId: req.user.id });
    if (!order) return res.status(404).json(NOT_FOUND);
    const view = async () => orders.viewForBuyer(await orders.readOrder(order.id) || order, await buyerSees(req));
    try {
      await act(order, req.body);
    } catch (err) {
      return await refusedHelp(res, err, view);
    }
    res.json({ order: await view() });
  } catch (err) {
    sendError(res, err, 'Order return error');
  }
};
buyerRouter.post('/:orderId/return', verifyToken, returnLimiter, buyerReturn((order, body) => orderReturns.ask(order, body)));
buyerRouter.post('/:orderId/return/sent', verifyToken, returnLimiter, buyerReturn((order, body) => orderReturns.sent(order, body)));
buyerRouter.delete('/:orderId/return', verifyToken, buyerReturn((order) => orderReturns.keepIt(order)));
buyerRouter.get('/:orderId/return/photo', verifyToken, async (req, res) => {
  try {
    const order = await orders.orderOfBuyer(req.params.orderId, { userId: req.user.id });
    if (!order) return res.status(404).json(NOT_FOUND);
    res.json(await orderReturns.photo(order));
  } catch (err) {
    sendError(res, err, 'Return photo error');
  }
});

// ── "Remind me to order this again" (services/ai/orderReminders.js) ──

/** Only the person who is signed in and whose order it is: a guest's has nobody to remind. */
const reminderRoute = (work) => async (req, res) => {
  try {
    const order = await orders.orderOfBuyer(req.params.orderId, { userId: req.user.id });
    if (!order) return res.status(404).json(NOT_FOUND);
    return res.json(await work(order, req.body));
  } catch (err) {
    return sendError(res, err, 'Order reminder error');
  }
};

buyerRouter.get('/:orderId/reorder-reminder', verifyToken, reminderRoute((order) => orderReminders.state(order)));
buyerRouter.post('/:orderId/reorder-reminder', verifyToken, tokenLimiter, reminderRoute((order, body) => orderReminders.set(order, body)));
buyerRouter.post('/:orderId/reorder-reminder/skip', verifyToken, tokenLimiter, reminderRoute((order, body) => orderReminders.skip(order, body)));
buyerRouter.post('/:orderId/reorder-reminder/pause', verifyToken, tokenLimiter, reminderRoute((order) => orderReminders.pause(order)));
buyerRouter.post('/:orderId/reorder-reminder/resume', verifyToken, tokenLimiter, reminderRoute((order) => orderReminders.resume(order)));
buyerRouter.delete('/:orderId/reorder-reminder', verifyToken, tokenLimiter, reminderRoute((order) => orderReminders.end(order)));

module.exports = { businessRouter, buyerRouter };
