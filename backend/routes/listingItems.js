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
const { LISTING_CATEGORIES } = require('../constants/marketplace');
const { itemsRoute } = require('../services/deals/switches');
const facts = require('../services/deals/items/facts');
const items = require('../services/deals/items/listing');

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

router.get('/:id/item', verifyToken, itemsRoute(async (req, res) => {
  const listing = await items.readFor(req.user.id, req.params.id);
  res.json(items.block(listing, { userId: req.user.id, home: await items.homeOf(req.user.id) }));
}));

router.put('/:id/item', verifyToken, validate(Joi.object({ ...given, facts_version: Joi.number().integer().min(1) }).or('kind', 'facts', 'handoff'), { hide: HIDE }), itemsRoute(async (req, res) => {
  res.json(await items.save(req.user, req.params.id, req.body));
}));

router.get('/:id/offer-form', verifyToken, itemsRoute(async (req, res) => {
  res.json(await items.form(req.user, req.params.id));
}));

router.post('/:id/offer-preview', verifyToken, validate(Joi.object({ terms: Joi.object().unknown(true).required() }), { hide: HIDE }), itemsRoute(async (req, res) => {
  res.json(await items.preview(req.user, req.params.id, req.body.terms));
}));

module.exports = router;
