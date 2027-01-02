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
const REVIEW_VERSION = /^[a-f0-9]{32}$/;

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
    version: Joi.string().pattern(REVIEW_VERSION),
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

// Several kinds of work at once, or [null] for any task: one saved search each. `previous` is each one as it was reviewed.
const severalSchema = Joi.object({
  categories: Joi.array().items(Joi.string().trim().min(1).max(100)).min(1).max(8)
    .allow(null).required(),
  ...searchSettings,
  previous: Joi.array().max(8).items(Joi.object({
    id: Joi.string().uuid().required(),
    version: Joi.string().pattern(REVIEW_VERSION).required(),
    category: Joi.string().max(100).allow(null).required(),
    latitude: searchSettings.latitude,
    longitude: searchSettings.longitude,
    radius_miles: searchSettings.radius_miles,
    notify: searchSettings.notify,
  })),
});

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
    const searches = await savedSearchesOf(req.user.id);
    const reviewId = req.query.review_id;
    if (reviewId === undefined) return res.json({ searches });
    const saved = searches.find((one) => one.id === reviewId);
    if (!saved) return changed(res);
    const blocked = directoryMessage(saved);
    if (blocked) return res.status(422).json({ code: 'DIRECTORY_ONLY', error: blocked });
    return await reviewSearch(res, req.user.id, saved);
  } catch (err) {
    logger.error('List saved searches failed', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to load saved searches' });
  }
});

const plainWords = (words) => String(words || '').trim().replace(/\s+/g, ' ');

/** The same words (in any capitals), kind, prices, schedule and pay: one search. */
const sameSearch = (saved, row) =>
  (canonicalGigCategory(saved.category) || '') === (canonicalGigCategory(row.category) || '') &&
  plainWords(saved.search).toLowerCase() === plainWords(row.search).toLowerCase() &&
  String(saved.min_price ?? '') === String(row.min_price ?? '') &&
  String(saved.max_price ?? '') === String(row.max_price ?? '') &&
  (saved.schedule_type || '') === (row.schedule_type || '') &&
  (saved.pay_type || '') === (row.pay_type || '');

const sameSettings = (saved, row) =>
  saved.latitude === row.latitude && saved.longitude === row.longitude &&
  Number(saved.radius_miles) === Number(row.radius_miles) && saved.notify === row.notify;

function changed(res) {
  return res.status(409).json({
    code: 'TASK_SEARCH_CHANGED',
    error: 'Check your saved searches before changing this alert.',
  });
}

// Only a review can obtain a version. A retry after a second pause must
// carry the original version even if the settings look identical again.
async function reviewSearch(res, userId, saved, row = saved, previous = null) {
  const { search, min_price, max_price, schedule_type, pay_type, latitude, longitude, radius_miles, notify } = row;
  const choice = { category: canonicalGigCategory(row.category) || null };
  if (previous) {
    const { name, ...settings } = previous;
    if (name !== saved.name || !sameSettings(saved, previous)) return changed(res);
    choice.previous = settings;
    choice.resume = !previous.notify && notify;
  }
  const { data, error } = await supabaseAdmin.rpc('save_gig_searches', {
    p_user_id: userId,
    p_filters: { search, min_price, max_price, schedule_type, pay_type, latitude, longitude, radius_miles, notify },
    p_choices: [choice],
    p_apply: Boolean(previous),
  });
  // Before the migration only the read can use the old snapshot. Never
  // follow an attempted write with a second write, even if its reply was lost.
  if (!previous && error?.code === 'PGRST202' && error.message?.includes('save_gig_searches')) {
    return res.json({ searches: [saved] });
  }
  if (error?.code === 'PT409' || error?.code === 'PT404' || error?.code === '23505') return changed(res);
  if (error?.code === 'PT400') return res.status(400).json({ error: 'Check your search settings.' });
  const result = Array.isArray(data) && data.length === 1 ? data[0] : null;
  if (error || !result) return res.status(503).json({ error: 'Could not confirm this search.' });
  if (result.id !== saved.id || result.user_id !== userId || result.name !== saved.name
    || !sameSearch(result, row) || !sameSettings(result, row)) return changed(res);
  if (previous) return res.json({ search: result, deduped: true });
  if (typeof result.version !== 'string' || !REVIEW_VERSION.test(result.version)) return changed(res);
  return res.json({ searches: [result] });
}

/**
 * POST /api/gigs/saved-searches
 * Saving again must not resume or move a search. An edit includes the
 * settings the person reviewed when opening the dialog.
 */
router.post('/saved-searches', verifyToken, validate(createSavedSearchSchema, {
  hide: ['previous', 'name', 'search', 'latitude', 'longitude'],
}), async (req, res) => {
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

    const existing = async (same) => {
      // A legacy name can carry a restriction even when the filters match.
      const blocked = directoryMessage(same);
      if (blocked) return res.status(422).json({ code: 'DIRECTORY_ONLY', error: blocked });

      const previous = body.previous;
      if (!previous) {
        if (!sameSettings(same, row)) return changed(res);
        return res.json({ search: same, deduped: true });
      }
      if (same.id !== previous.id) return changed(res);
      if (previous.version) return reviewSearch(res, userId, same, row, previous);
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
      if (error?.code === 'PT409') return changed(res);
      if (error) throw error;
      if (!data) return changed(res);
      return res.json({ search: data, deduped: true });
    };

    const kept = await savedSearchesOf(userId);
    const same = kept.find((saved) => sameSearch(saved, row));
    if (same) return await existing(same);
    if (body.previous) return changed(res);
    if (kept.length >= MAX_SAVED_SEARCHES) {
      return res.status(400).json({ error: `You can keep up to ${MAX_SAVED_SEARCHES} saved searches` });
    }

    const { data, error } = await supabaseAdmin
      .from('GigSavedSearch')
      .insert(row)
      .select()
      .single();

    if (error?.code === 'PT409') {
      if (error.message !== 'TASK_SEARCH_LIMIT') return changed(res);
      return res.status(409).json({
        code: 'TASK_SEARCH_LIMIT',
        error: `You can keep up to ${MAX_SAVED_SEARCHES} saved searches`,
      });
    }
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
 * POST /api/gigs/saved-searches/several
 * Up to eight kinds of work, or any task (`categories` null), with one area, distance and alert setting: all are saved or
 * none. Without `previous` nothing is written: the answer is each kind as it is saved now (null: not yet), with the
 * version a later save has to name. A kind that is paused starts again only when it was reviewed as paused.
 */
router.post('/saved-searches/several', verifyToken, validate(severalSchema, { hide: ['latitude', 'longitude', 'previous'] }), async (req, res) => {
  const userId = req.user.id;
  const gone = () => res.status(503).json({ error: 'Could not confirm your alerts. Look at them before you try again.' });
  try {
    const { categories, previous, ...settings } = req.body;
    const kinds = categories ? categories.map((kind) => canonicalGigCategory(kind)) : [null];
    if (new Set(kinds).size !== kinds.length) return res.status(400).json({ error: 'Choose each kind of work once.' });
    for (const category of kinds) {
      const refusal = await saveRefusal(userId, { category });
      if (refusal) return res.status(refusal.status).json(refusal.body);
    }
    const before = new Map((previous || []).map(({ category, ...one }) => [canonicalGigCategory(category) || null, one]));
    const choices = kinds.map((category) => {
      const was = before.get(category);
      return was ? { category, previous: was, resume: settings.notify && !was.notify } : { category };
    });
    const { data, error } = await supabaseAdmin.rpc('save_gig_searches', {
      p_user_id: userId, p_filters: settings, p_choices: choices, p_apply: Boolean(previous),
    });
    if (error?.code === 'PT409' && error.message === 'TASK_SEARCH_LIMIT') {
      return res.status(409).json({ code: 'TASK_SEARCH_LIMIT', error: `Nothing was saved. You can keep up to ${MAX_SAVED_SEARCHES} saved searches, and these would be more. Choose fewer, or delete some in Saved.` });
    }
    if (error?.code === 'PT409' || error?.code === 'PT404' || error?.code === '23505') return changed(res);
    if (error?.code === 'PT400') return res.status(400).json({ error: 'Check your search settings.' });
    if (error || !Array.isArray(data) || data.length !== kinds.length) return gone();
    const searches = data.map((one) => (one.id ? one : null));
    if (searches.some((one) => one && one.user_id !== userId)) return gone();
    // An old name can carry a restriction even where the kind doesn't.
    const blocked = searches.map((one) => one && directoryMessage(one)).find(Boolean);
    if (blocked && !previous) return res.status(422).json({ code: 'DIRECTORY_ONLY', error: blocked });
    if (previous && searches.some((one) => !one || !sameSettings(one, settings))) return changed(res);
    return res.json({ searches });
  } catch (err) {
    logger.error('Save several searches failed', { error: err.message, userId });
    return gone();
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
