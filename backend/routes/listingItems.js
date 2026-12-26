'use strict';

/**
 * What an item is and how it changes hands (docs/product/deal-agent/07-items-contract.md, sections 3 to 5): the list a seller confirms from, what
 * they confirmed, and the form an offer is made with. Behind `deal_items`; without it every address here answers 404 ITEMS_OFF.
 * Mounted before routes/listings.js, whose `/:id` would take `/item-facts` for a listing.
 */

const router = require('express').Router();
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { dealQuestionLimiter } = require('../middleware/rateLimiter');
const { LISTING_CATEGORIES } = require('../constants/marketplace');
const { itemsRoute } = require('../services/deals/switches');
const facts = require('../services/deals/items/facts');
const items = require('../services/deals/items/listing');
const offers = require('../services/deals/items/offers');
const questions = require('../services/deals/items/questions');
const inbox = require('../services/deals/items/inbox');
const board = require('../services/deals/items/board');
const talks = require('../services/deals/items/talk/talks');
const { DealError } = require('../services/deals/switches');
const { isUuid } = require('../services/ai/assistantKit');
const stripeService = require('../stripe/stripeService');

// The answers and hours themselves are checked against the kind's own list (items/facts.js, items/handoff.js).
const given = {
  kind: Joi.string().max(40), facts: Joi.object().pattern(Joi.string().max(40), Joi.any()).max(20), handoff: Joi.object().unknown(true).allow(null),
};
const HIDE = ['terms', 'facts', 'handoff'];

router.get('/item-facts', verifyToken, itemsRoute(async (req, res) => {
  const { category, kind = null, text = '' } = req.query;
  if (!LISTING_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Choose a category first.', code: 'CATEGORY_INVALID' });
  return res.json(facts.catalogue({ category, kind: String(kind || ''), text: String(text || '') }));
}));

// What a price would leave its seller, while they type one: the server's own sum for this person, because no app has a fee of its own. Nothing is stored.
const CENTS = /^\d{1,9}$/;
router.get('/you-receive', verifyToken, dealQuestionLimiter, itemsRoute(async (req, res) => {
  const amounts = String(req.query.cents || '').split(',').filter(Boolean);
  const least = String(req.query.least || '');
  if ((!amounts.length && !least) || amounts.length > 6 || ![...amounts, ...(least ? [least] : [])].every((one) => CENTS.test(one) && Number(one) <= offers.MOST_CENTS)) return res.status(400).json({ error: 'Use dollars and cents, like $40.50.', code: 'MONEY_INVALID' });
  const rate = await stripeService.itemRate(req.user.id);
  const gross = Number(least) ? offers.grossFor(Number(least), rate) : null;
  return res.json({ sums: amounts.map((one) => offers.sumFor(Number(one), rate)), least: gross ? { amount_cents: gross, line: offers.leastLine(gross, Number(least)) } : null });
}));

router.get('/:id/item', verifyToken, itemsRoute(async (req, res) => {
  const listing = await items.readFor(req.user.id, req.params.id);
  res.json(await items.blockFor(listing, req.user.id));
}));

router.put('/:id/item', verifyToken, validate(Joi.object({ ...given, facts_version: Joi.number().integer().min(1) }).or('kind', 'facts', 'handoff'), { hide: HIDE }), itemsRoute(async (req, res) => {
  res.json(await items.save(req.user, req.params.id, req.body));
}));

// Tried while somebody chooses a price and an hour: nothing is stored, and the limit is their own (middleware/rateLimiter.js).
router.get('/:id/offer-form', verifyToken, itemsRoute(async (req, res) => {
  res.json(await items.form(req.user, req.params.id));
}));

router.post('/:id/offer-preview', verifyToken, dealQuestionLimiter, validate(Joi.object({ terms: Joi.object().unknown(true).required() }), { hide: HIDE }), itemsRoute(async (req, res) => {
  res.json(await items.preview(req.user, req.params.id, req.body.terms));
}));

// A seller's offers, ranked by their own strategy (section 8). Theirs alone.
router.get('/:id/inbox', verifyToken, itemsRoute(async (req, res) => {
  const listing = await items.mine(req.user.id, req.params.id);
  const [deal, on] = await Promise.all([board.dealFor(req.user, listing.id), talks.talkOn(req.user)]);
  res.json(await inbox.page(listing, { deal, on }));
}));

// One question for everyone who wants to know (section 6). Who asked is in none of these answers.
router.post('/:id/ask', verifyToken, validate(Joi.object({ keys: Joi.array().items(Joi.string().max(40)).min(1).max(6).required() })), itemsRoute(async (req, res) => {
  res.json(await questions.ask(req.user, req.params.id, req.body.keys));
}));
router.get('/:id/ask', verifyToken, itemsRoute(async (req, res) => {
  res.json(await questions.list(req.user, req.params.id));
}));
router.post('/:id/ask/:key/answer', verifyToken, validate(Joi.object({ answer: Joi.any().required(), publish: Joi.boolean().default(false), facts_version: Joi.number().integer().min(1) }), { hide: ['answer'] }), itemsRoute(async (req, res) => {
  res.json(await questions.answer(req.user, req.params.id, req.params.key, req.body));
}));
router.post('/:id/ask/:key/skip', verifyToken, itemsRoute(async (req, res) => {
  res.json(await questions.skip(req.user, req.params.id, req.params.key));
}));

// Offers for discussion on an item (section 9). A person's words have no field here. Reading, passing and taking over work with the switch
// off, so that what is under way can end; the others ask for it themselves.
const once = { request_id: Joi.string().uuid().required() };
const step = { ...once, revision: Joi.number().integer().min(1).required() };
const terms = Joi.object().unknown(true).required();
const talkRoute = (handler) => async (req, res, next) => {
  try {
    if (![req.params.id, req.params.talkId || req.params.id].every(isUuid)) throw new DealError(404, 'TALK_NOT_FOUND', 'This isn’t here any more.');
    res.set('Cache-Control', 'private, no-store');
    const { status = 200, talk, ...rest } = await handler(req);
    return res.status(status).json(talk || rest);
  } catch (err) {
    if (err instanceof DealError) return res.status(err.status).json({ error: err.message, code: err.code, ...err.more });
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    return next(err);
  }
};
router.get('/:id/talks', verifyToken, talkRoute((req) => talks.list(req.user, req.params.id)));
router.post('/:id/talks', verifyToken, validate(Joi.object({ ...once, offer_id: Joi.string().uuid().allow(null), terms }), { hide: HIDE }), talkRoute((req) => talks.start(req.user, req.params.id, req.body)));
router.post('/:id/talks/preview', verifyToken, dealQuestionLimiter, validate(Joi.object({ talk_id: Joi.string().uuid().allow(null), offer_id: Joi.string().uuid().allow(null), terms }), { hide: HIDE }), talkRoute((req) => talks.preview(req.user, req.params.id, req.body)));
router.get('/:id/talks/:talkId', verifyToken, talkRoute(async (req) => ({ talk: await talks.read(req.user, req.params.id, req.params.talkId) })));
router.post('/:id/talks/:talkId/offer', verifyToken, validate(Joi.object({ ...step, terms }), { hide: HIDE }), talkRoute((req) => talks.add(req.user, req.params.id, req.params.talkId, req.body)));
for (const say of ['agree', 'pass']) router.post(`/:id/talks/:talkId/${say}`, verifyToken, validate(Joi.object(step)), talkRoute((req) => talks.settle(req.user, req.params.id, req.params.talkId, say, req.body)));
router.post('/:id/talks/:talkId/take-over', verifyToken, talkRoute(async (req) => ({ talk: await talks.takeOver(req.user, req.params.id, req.params.talkId) })));

module.exports = router;
