/**
 * Gig saved searches (P6) — save the filter set you're browsing with and
 * get alerted when a new task matches (`services/savedSearchAlertService`).
 *
 * Mounted at `/api/gigs` BEFORE `routes/gigs.js` (app.js) so the static
 * `/saved-searches` paths never collide with the `/:id` routes.
 */

const express = require('express');
const Joi = require('joi');
const { canonicalGigCategory } = require('../services/magicTaskService');

const { clinicalDirectoryMessage } = require('../utils/clinicalDirectory');
const { adultRefusal } = require('../services/gigEligibility');

const router = express.Router();
router.use('/saved-searches', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');

const MAX_SAVED_SEARCHES = 20;

function directoryMessage({ name, search, category }) {
  return clinicalDirectoryMessage(name, search, category)
    || clinicalDirectoryMessage(name) || clinicalDirectoryMessage(search) || clinicalDirectoryMessage(category);
}

// Keep the existing adult confirmation at offer time. A known minor cannot start alerts.
// Pausing or deleting an old search must always be possible.
async function saveRefusal(userId, filters) {
  const message = directoryMessage(filters);
  if (message) return { status: 422, body: { code: 'DIRECTORY_ONLY', error: message } };
  const refusal = await adultRefusal(userId, 'make an offer');
  return refusal?.body?.code === 'ADULT_CONFIRM_NEEDED' ? null : refusal;
}

const searchSettings = {
  latitude: Joi.number().min(-90).max(90).required(),
  longitude: Joi.number().min(-180).max(180).required(),
  radius_miles: Joi.number().greater(0).max(100).required(),
  notify: Joi.boolean().required(),
};

const createSavedSearchSchema = Joi.object({
  previous: Joi.object({
    id: Joi.string().uuid().required(),
    name: Joi.string().max(120).allow('', null).required(),
    ...searchSettings,
  }),
  name: Joi.string().max(120).allow('', null).optional(),
  category: Joi.string().max(100).allow('', null).optional(),
  search: Joi.string().max(200).allow('', null).optional(),
  min_price: Joi.number().min(0).max(100000).allow(null).optional(),
  max_price: Joi.number().min(0).max(100000).allow(null).optional(),
  schedule_type: Joi.string().valid('asap', 'today', 'scheduled', 'flexible').allow(null).optional(),
  pay_type: Joi.string().valid('fixed', 'hourly', 'offers').allow(null).optional(),
  ...searchSettings,
  radius_miles: searchSettings.radius_miles.optional(),
  notify: searchSettings.notify.optional(),
}).with('previous', ['radius_miles', 'notify']);

const updateSavedSearchSchema = Joi.object({
  name: Joi.string().max(120).allow('', null),
  notify: Joi.boolean(),
  radius_miles: Joi.number().greater(0).max(100),
}).min(1);

/** The caller's saved searches, newest first. */
async function savedSearchesOf(userId) {
  const { data, error } = await supabaseAdmin
    .from('GigSavedSearch')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

/**
 * GET /api/gigs/saved-searches
 * The caller's saved searches, newest first.
 */
router.get('/saved-searches', verifyToken, async (req, res) => {
  try {
    res.json({ searches: await savedSearchesOf(req.user.id) });
  } catch (err) {
    logger.error('List saved searches failed', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to load saved searches' });
  }
});

const plainWords = (words) => String(words || '').trim().replace(/\s+/g, ' ');

/** The same words (in any capitals), kind, prices, schedule and pay: one search. */
const sameSearch = (saved, row) =>
  (canonicalGigCategory(saved.category) || '') === (row.category || '') &&
  plainWords(saved.search).toLowerCase() === (row.search || '').toLowerCase() &&
  String(saved.min_price ?? '') === String(row.min_price ?? '') &&
  String(saved.max_price ?? '') === String(row.max_price ?? '') &&
  (saved.schedule_type || '') === (row.schedule_type || '') &&
  (saved.pay_type || '') === (row.pay_type || '');

/**
 * POST /api/gigs/saved-searches
 * Saving again must not resume or move a search. An edit includes the
 * settings the person reviewed when opening the dialog.
 */
router.post('/saved-searches', verifyToken, validate(createSavedSearchSchema), async (req, res) => {
  const userId = req.user.id;
  try {
    const body = req.body;
    const refusal = await saveRefusal(userId, body);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    const row = {
      user_id: userId,
      name: body.name || null,
      category: canonicalGigCategory(body.category) || null,
      search: plainWords(body.search) || null,
      min_price: body.min_price ?? null,
      max_price: body.max_price ?? null,
      schedule_type: body.schedule_type || null,
      pay_type: body.pay_type || null,
      latitude: body.latitude,
      longitude: body.longitude,
      radius_miles: body.radius_miles ?? 5,
      notify: body.notify ?? true,
    };

    const changed = () => res.status(409).json({
      code: 'TASK_SEARCH_CHANGED',
      error: 'Check your saved searches before changing this alert.',
    });
    const existing = async (same) => {
      // A legacy name can carry a restriction even when the filters match.
      const blocked = directoryMessage(same);
      if (blocked) return res.status(422).json({ code: 'DIRECTORY_ONLY', error: blocked });

      const previous = body.previous;
      if (!previous) {
        if (same.latitude !== row.latitude || same.longitude !== row.longitude
          || Number(same.radius_miles) !== row.radius_miles || same.notify !== row.notify) return changed();
        return res.json({ search: same, deduped: true });
      }
      if (same.id !== previous.id) return changed();
      // Match at write time too. A concurrent edit, pause or removal wins.
      const edit = supabaseAdmin.from('GigSavedSearch')
        .update({
          notify: row.notify,
          latitude: row.latitude,
          longitude: row.longitude,
          radius_miles: row.radius_miles,
        })
        .eq('id', previous.id)
        .eq('user_id', userId)
        .eq('latitude', previous.latitude)
        .eq('longitude', previous.longitude)
        .eq('radius_miles', previous.radius_miles)
        .eq('notify', previous.notify);
      const named = previous.name === null ? edit.is('name', null) : edit.eq('name', previous.name);
      const { data, error } = await named.select().maybeSingle();
      if (error) throw error;
      if (!data) return changed();
      return res.json({ search: data, deduped: true });
    };

    const kept = await savedSearchesOf(userId);
    const same = kept.find((saved) => sameSearch(saved, row));
    if (same) return await existing(same);
    if (body.previous) return changed();
    if (kept.length >= MAX_SAVED_SEARCHES) {
      return res.status(400).json({ error: `You can keep up to ${MAX_SAVED_SEARCHES} saved searches` });
    }

    const { data, error } = await supabaseAdmin
      .from('GigSavedSearch')
      .insert(row)
      .select()
      .single();

    if (String(error?.code) === '23505') {
      // Saved by another tap in the meantime.
      const other = (await savedSearchesOf(userId)).find((saved) => sameSearch(saved, row));
      if (other) return await existing(other);
    }
    if (error) throw error;
    res.status(201).json({ search: data });
  } catch (err) {
    logger.error('Create saved search failed', { error: err.message, userId });
    res.status(500).json({ error: 'Failed to save search' });
  }
});

/**
 * PATCH /api/gigs/saved-searches/:id
 * Rename / toggle notify / adjust radius.
 */
router.patch('/saved-searches/:id', verifyToken, validate(updateSavedSearchSchema), async (req, res) => {
  try {
    const pauseOnly = req.body.notify === false && Object.keys(req.body).length === 1;
    if (!pauseOnly) {
      const { data: current, error: readError } = await supabaseAdmin
        .from('GigSavedSearch')
        .select('name, search, category')
        .eq('id', req.params.id)
        .eq('user_id', req.user.id)
        .maybeSingle();
      if (readError) throw readError;
      if (!current) return res.status(404).json({ error: 'Saved search not found' });
      const refusal = await saveRefusal(req.user.id, { ...current, ...req.body });
      if (refusal) return res.status(refusal.status).json(refusal.body);
    }
    const { data, error } = await supabaseAdmin
      .from('GigSavedSearch')
      .update(req.body)
      .eq('id', req.params.id)
      .eq('user_id', req.user.id)
      .select()
      .single();
    if (error || !data) return res.status(404).json({ error: 'Saved search not found' });
    res.json({ search: data });
  } catch (err) {
    logger.error('Update saved search failed', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to update saved search' });
  }
});

/**
 * DELETE /api/gigs/saved-searches/:id
 */
router.delete('/saved-searches/:id', verifyToken, async (req, res) => {
  try {
    const { error } = await supabaseAdmin
      .from('GigSavedSearch')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.user.id);
    if (error) throw error;
    res.json({ message: 'Saved search deleted' });
  } catch (err) {
    logger.error('Delete saved search failed', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to delete saved search' });
  }
});

module.exports = router;
