'use strict';

/**
 * Admin: reports of the business map's catalog listings (docs/product/business-discovery-map/CONTRACT.md §8).
 * Mount at: app.use('/api/admin/business-listing-reports', require('./routes/adminBusinessListingReports'));
 *
 *   GET  /?status=open      reports, oldest first, with the listing they are about (name, kind, city, state)
 *   POST /:reportId/accept  an accepted report of kind closed, not_a_business, duplicate or remove_my_listing hides the
 *                           listing on the map, in search and on its card within minutes, across monthly rebuilds
 *   POST /:reportId/reject
 *
 * A report's note and who wrote it are shown to the admin only.
 */

const express = require('express');
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const catalog = require('../services/businessCatalog');
const exclusions = require('../services/businessMap/exclusions');

const router = express.Router();
router.use(verifyToken, requireAdmin);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = new Set(['open', 'accepted', 'rejected']);
const COLUMNS = 'id, pantopus_id, reporter_user_id, kind, note, status, created_at, reviewed_at, reviewed_by';

router.get('/', async (req, res) => {
  try {
    const status = STATUSES.has(String(req.query.status)) ? String(req.query.status) : 'open';
    const { data, error } = await supabaseAdmin.from('BusinessListingReport').select(COLUMNS)
      .eq('status', status).order('created_at', { ascending: status === 'open' }).limit(200);
    if (error) throw error;
    const listings = {};
    for (const id of new Set((data || []).map((r) => r.pantopus_id))) {
      const place = await catalog.byId(id);
      listings[id] = place ? {
        name: place.name, category: place.category, city: place.city, state: place.state,
        serves_area: Boolean(place.home_like),
      } : null;
    }
    return res.json({ reports: (data || []).map((r) => ({ ...r, listing: listings[r.pantopus_id] || null })) });
  } catch (err) {
    logger.error('admin.business_listing_reports_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to load reports' });
  }
});

function decide(status) {
  return async (req, res) => {
    if (!UUID.test(req.params.reportId)) return res.status(400).json({ error: 'Invalid report id' });
    try {
      const { data, error } = await supabaseAdmin.from('BusinessListingReport')
        .update({ status, reviewed_at: new Date().toISOString(), reviewed_by: req.user.id })
        .eq('id', req.params.reportId)
        .eq('status', 'open')
        .select(COLUMNS)
        .maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'No open report with that id' });
      exclusions.invalidate();
      logger.info('admin.business_listing_report_decided', { report_id: data.id, status, kind: data.kind });
      return res.json({ report: data });
    } catch (err) {
      logger.error('admin.business_listing_report_decide_failed', { error: err.message });
      return res.status(500).json({ error: 'Failed to update the report' });
    }
  };
}

router.post('/:reportId/accept', decide('accepted'));
router.post('/:reportId/reject', decide('rejected'));

module.exports = router;
