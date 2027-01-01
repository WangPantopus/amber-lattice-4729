'use strict';

/**
 * The business map's catalog listings (docs/product/business-discovery-map/CONTRACT.md §6, §8). Mounted on
 * /api/businesses before routes/businesses.js (static: /listings/*).
 *
 *   GET  /listings/:id           business_map  one listing's card; `lat` and `lng`, when the app has the listing's point,
 *                                              find an OpenStreetMap storefront again after a restart
 *   POST /listings/:id/reports   business_map  { kind, note }: closed, wrong place, not a business, a duplicate, or
 *                                              (its owner) remove my listing. 201, or 200 when this person's open report
 *                                              of that kind is already there.
 *
 * Every route needs a signed-in person; with the switch off for them, for an unknown id and for any row the map never
 * shows, it answers 404 { error: 'Not found' }.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const requireFeatureFlag = require('../middleware/requireFeatureFlag');
const logger = require('../utils/logger');
const supabaseAdmin = require('../config/supabaseAdmin');
const { listingCardWithMeta, showableRow } = require('../services/businessMap/listing');
const { createSubmission } = require('../services/businessMap/submissions');
const { getOwnerPromptState } = require('../services/businessMap/ownerPrompt');
const { notifyListingToReview } = require('../services/adminAlerts');

const router = express.Router();
const mapOn = requireFeatureFlag('business_map');

const perPerson = (windowMs, limit, message) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { error: message, code: 'rate_limited' },
});
const cardLimiter = perPerson(60_000, 120, 'Too many requests. Wait a moment and try again.');
const reportLimiter = perPerson(60 * 60_000, 30, 'Too many reports. Try again later.');
const submissionLimiter = perPerson(24 * 60 * 60_000, 10, 'You\u2019ve suggested 10 businesses today. Try again tomorrow.');
const ownerPromptLimiter = perPerson(60_000, 60, 'Too many requests. Wait a moment and try again.');

const REPORT_KINDS = ['closed', 'wrong_place', 'not_a_business', 'duplicate', 'remove_my_listing', 'other'];
const REPORT_COLUMNS = 'id, pantopus_id, kind, status, created_at';

const notFound = (res) => res.status(404).json({ error: 'Not found' });

/** The point the app has the listing at (`lat`, `lng`), or null. */
function pointOf(query) {
  const [lat, lng] = [parseFloat(query.lat), parseFloat(query.lng)];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

const QUEUES = {
  report: 'BusinessListingReport',
  submission: 'BusinessListingSubmission',
};

/** Tells the admins something waits, unless something of that kind sent in the last day still does. Never throws. */
async function tellAdmins(kind) {
  try {
    const { count, error } = await supabaseAdmin.from(QUEUES[kind]).select('id', { count: 'exact', head: true })
      .eq('status', 'open').gte('created_at', new Date(Date.now() - 24 * 60 * 60_000).toISOString());
    if (error) throw error;
    if (count === 1) await notifyListingToReview({ kind });
  } catch (err) {
    logger.warn('business_map.review_alert_failed', { kind, error: err.message });
  }
}

router.post('/listings/submissions', verifyToken, mapOn, submissionLimiter, async (req, res) => {
  try {
    const result = await createSubmission({ userId: req.user.id, body: req.body });
    if (result.status === 201) tellAdmins('submission');
    return res.status(result.status).json(result.body);
  } catch (err) {
    logger.error('business_map.submission_failed', { error: err.message });
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

// Wave 4 sole-proprietor owner prompts (Step 6b): available to all signed-in users regardless of business_map flag.
router.get('/owner-prompt', verifyToken, ownerPromptLimiter, async (req, res) => {
  try {
    const prompt = await getOwnerPromptState(req.user.id);
    res.set('Cache-Control', 'private, max-age=60');
    return res.json(prompt);
  } catch (err) {
    logger.warn('business_owner_prompt.failed', { error: err.message });
    return res.status(503).json({ error: 'Could not check eligibility right now.' });
  }
});

router.get('/listings/:id', verifyToken, mapOn, cardLimiter, async (req, res) => {
  try {
    const result = await listingCardWithMeta(req.params.id, pointOf(req.query));
    if (!result && require('../services/businessCatalog').missing()) {
      return res.status(503).json({ error: "We couldn't load this business. Please try again.", code: 'LISTINGS_UNAVAILABLE' });
    }
    if (!result) return notFound(res);
    res.set('ETag', result.etag);
    res.set('Cache-Control', 'private, max-age=60, stale-while-revalidate=300');
    if (req.fresh) return res.status(304).end();
    return res.json(result.card);
  } catch (err) {
    logger.error('business_map.listing_failed', { error: err.message });
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

router.post('/listings/:id/reports', verifyToken, mapOn, reportLimiter, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const kind = String(body.kind || '');
    if (!REPORT_KINDS.includes(kind)) {
      return res.status(400).json({ error: 'Choose what is wrong with this listing.', code: 'invalid_kind' });
    }
    const note = body.note == null ? null : String(body.note).trim().slice(0, 1000) || null;
    const found = await showableRow(req.params.id, pointOf(req.query));
    if (!found) return notFound(res);
    const pantopusId = found.row.pantopus_id;
    const mine = () => supabaseAdmin.from('BusinessListingReport').select(REPORT_COLUMNS)
      .eq('pantopus_id', pantopusId).eq('reporter_user_id', req.user.id).eq('kind', kind).eq('status', 'open')
      .maybeSingle();
    const { data: existing, error: readError } = await mine();
    if (readError) throw readError;
    if (existing) return res.status(200).json({ report: existing });
    const { data: created, error } = await supabaseAdmin.from('BusinessListingReport')
      .insert({ pantopus_id: pantopusId, reporter_user_id: req.user.id, kind, note })
      .select(REPORT_COLUMNS)
      .single();
    if (error) {
      // Two reports at once: the unique index kept one; answer it.
      if (error.code === '23505') {
        const { data: again } = await mine();
        if (again) return res.status(200).json({ report: again });
      }
      throw error;
    }
    tellAdmins('report');
    return res.status(201).json({ report: created });
  } catch (err) {
    logger.error('business_map.report_failed', { error: err.message });
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

module.exports = router;
