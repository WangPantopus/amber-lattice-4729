'use strict';

/**
 * Saved: everything a person saved, whatever it is, mounted at /api/saved (services/saved/savedList.js).
 *
 *   GET    /            ?category=&cursor=&limit=&q=   newest save first, with each category's count; `q` finds by words
 *   PUT    /plan/:id    saves a plan, and PUT /product/:id one product or service of a business; every other thing is
 *                       saved by its own route
 *   GET    /products    ?business_id=   { ids }: which of one business's products and services are saved, for its page
 *   DELETE /:kind/:id   takes one off, even one that is gone; answers `undo`, good for ten minutes
 *   POST   /undo        { undo }   puts it back where it was
 *
 * Only ever the caller's own.
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const saved = require('../services/saved/savedList');
const undo = require('../services/saved/savedUndo');
const products = require('../services/saved/productSaves');

const router = express.Router();
router.use(verifyToken);
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

const me = (req) => ({ id: String(req.user.id), role: req.user.role });
const route = (sorry, run) => async (req, res) => {
  try {
    res.json(await run(req));
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message, code: err.code });
    logger.error('saved.failed', { userId: req.user?.id, path: req.path, error: err.message });
    return res.status(500).json({ error: `${sorry}. Please try again.`, code: 'INTERNAL_ERROR' });
  }
  return undefined;
};

router.get('/', route("Couldn't load your Saved", (req) => saved.list(me(req), {
  category: typeof req.query.category === 'string' && req.query.category !== 'all' ? req.query.category : null,
  cursor: typeof req.query.cursor === 'string' ? req.query.cursor : null,
  q: typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : null,
  limit: Math.min(Math.max(parseInt(req.query.limit, 10) || saved.PAGE, 1), 60),
})));

router.put('/plan/:id', route("Couldn't save this plan", (req) => saved.savePlan(me(req), req.params.id)));

router.get('/products', route("Couldn't load your Saved", (req) => products.savedAt(me(req), String(req.query.business_id || ''))));

router.put('/product/:id', route("Couldn't save this", (req) => products.saveProduct(me(req), req.params.id)));

router.post('/undo', validate(Joi.object({ undo: Joi.string().max(20000).required() })), route("Couldn't put it back", async (req) => {
  const rows = undo.readToken(req.body.undo, req.user.id);
  if (!rows) throw Object.assign(new Error('It has been a while. Save it again from its own page.'), { statusCode: 410, code: 'UNDO_ENDED' });
  const back = await undo.putBack(rows, req.user.id);
  // Existing clients restore the cached Task on any successful response.
  if (!back && rows.some((row) => row.table === 'GigSave')) {
    throw Object.assign(new Error("This task isn't available any more."), { statusCode: 410, code: 'UNDO_ENDED' });
  }
  if (rows.some((row) => row.table === 'SavedPlace')) saved.placesChanged(req.user.id);
  return { restored: back > 0 };
}));

router.delete('/:kind/:id', route("Couldn't take it off Saved", (req) => saved.remove(me(req), req.params.kind, req.params.id)));

module.exports = router;
