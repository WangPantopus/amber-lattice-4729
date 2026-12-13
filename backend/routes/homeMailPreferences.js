'use strict';

/**
 * A household's local-offer preferences (Wave E, E-PR2), mounted at /api/homes. 404 unless
 * `business_mail_campaigns` is on for the signed-in person.
 *
 *   GET   /:homeId/mail-preferences   any resident who may read the Home's mail (the address is proven)
 *   PATCH /:homeId/mail-preferences   the Home's owner or an admin; any subset of the four settings
 *
 * Both answer `category_options`, the fixed list of kinds of business ([{ key, label }]) that `preferred_categories`
 * is chosen from; a PATCH with any other value is refused.
 *
 * The two-segment path never collides with home.js's /:id.
 */

const express = require('express');
const Joi = require('joi');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const requireFeatureFlag = require('../middleware/requireFeatureFlag');
const logger = require('../utils/logger');
const { getAccessibleHomeIds } = require('../utils/homeMailAccess');
const { checkHomePermission } = require('../utils/homePermissions');
const homePreferences = require('../services/mailCampaigns/homePreferences');
const C = require('../services/mailCampaigns/constants');

const CATEGORY_KEYS = homePreferences.CATEGORY_OPTIONS.map((option) => option.key);

const router = express.Router();
const flagged = requireFeatureFlag(C.FLAG);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const updateSchema = Joi.object({
  allow_local_offers: Joi.boolean(),
  max_offers_per_week: Joi.number().integer().min(0).max(10),
  preferred_categories: Joi.array().items(Joi.string().valid(...CATEGORY_KEYS)).max(CATEGORY_KEYS.length),
  blocked_business_ids: Joi.array().items(Joi.string().uuid()).max(200),
}).min(1);

const NOT_YOURS = { error: "You can't open this home's mail settings.", code: 'MAIL_HOME_NOT_YOURS' };

/** The Home's id when the caller may read its mail; otherwise the refusal is sent and null answered. */
async function readableHome(req, res) {
  const homeId = String(req.params.homeId || '').toLowerCase();
  if (!UUID.test(homeId) || !(await getAccessibleHomeIds(req.user.id)).includes(homeId)) {
    res.status(403).json(NOT_YOURS);
    return null;
  }
  return homeId;
}

router.get('/:homeId/mail-preferences', verifyToken, flagged, async (req, res) => {
  try {
    const homeId = await readableHome(req, res);
    if (!homeId) return undefined;
    const access = await checkHomePermission(homeId, req.user.id);
    return res.json({
      preferences: await homePreferences.get(homeId),
      category_options: homePreferences.CATEGORY_OPTIONS,
      can_edit: access.hasAccess && ['owner', 'admin'].includes(access.effective_role_base),
    });
  } catch (err) {
    logger.error('homeMailPreferences.get_failed', { error: err.message });
    return res.status(500).json({ error: "Couldn't load the mail settings. Try again in a moment.", code: 'INTERNAL_ERROR' });
  }
});

router.patch('/:homeId/mail-preferences', verifyToken, flagged, validate(updateSchema), async (req, res) => {
  try {
    const homeId = await readableHome(req, res);
    if (!homeId) return undefined;
    const access = await checkHomePermission(homeId, req.user.id);
    if (!access.hasAccess || !['owner', 'admin'].includes(access.effective_role_base)) {
      return res.status(403).json({ error: 'Only the home’s owner or an admin can change these settings.', code: 'MAIL_PREFERENCES_FORBIDDEN' });
    }
    const result = await homePreferences.update(homeId, req.user.id, req.body);
    return res.json({ ...result, category_options: homePreferences.CATEGORY_OPTIONS, can_edit: true });
  } catch (err) {
    logger.error('homeMailPreferences.update_failed', { error: err.message });
    return res.status(500).json({ error: "Couldn't save the mail settings. Try again in a moment.", code: 'INTERNAL_ERROR' });
  }
});

module.exports = router;
