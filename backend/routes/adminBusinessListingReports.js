'use strict';

/**
 * Admin: reports & listing overrides for the business map (docs/product/business-discovery-map/CONTRACT.md §8;
 * docs/product/business-catalog-v2/02-data-and-api-contracts.md §3.1–§3.2).
 *
 * Mounted at:
 *   app.use('/api/admin/business-listing-reports', require('./routes/adminBusinessListingReports'));
 *   app.use('/api/admin/business-listing-overrides', require('./routes/adminBusinessListingReports').overridesRouter);
 *
 * Reports router:
 *   GET  /?status=open      reports, oldest first, with the listing they are about (name, kind, city, state)
 *   POST /:reportId/accept  accepts a report; hiding kinds suppress the listing, and an optional `{ override }`
 *                           body saves an address/pin/metadata correction that survives monthly catalog rebuilds
 *   POST /:reportId/reject
 *
 * Overrides router:
 *   GET    /?limit=100&offset=0   active overrides, newest first
 *   PUT    /:pantopusId           upsert a direct admin override (auto-geocodes via Address Registry if lat/lng omitted)
 *   DELETE /:pantopusId           clear an active override (retains report audit history)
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
const submissions = require('../services/businessMap/submissions');
const addressRegistry = require('../services/propertyRecords/registry');
const { normalizeUsNumber } = require('../services/fastCheck/phoneProvider');

const router = express.Router();
router.use(verifyToken, requireAdmin);

const overridesRouter = express.Router();
overridesRouter.use(verifyToken, requireAdmin);

const submissionsRouter = express.Router();
submissionsRouter.use(verifyToken, requireAdmin);

const SUBMISSION_STATUSES = new Set(['open', 'approved', 'rejected', 'superseded']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PANTOPUS_ID = /^(biz_[a-z0-9]{1,40}|osm:[nwr][0-9]{1,20}|biz_sub_[a-z0-9]{1,40})$/;
const STATE_RE = /^[A-Z]{2}$/;
const ZIP_RE = /^[0-9]{5}$/;
const E164_RE = /^\+1[2-9][0-9]{2}[2-9][0-9]{6}$/;
const STATUSES = new Set(['open', 'accepted', 'rejected']);

const REPORT_COLUMNS = 'id, pantopus_id, reporter_user_id, kind, note, status, created_at, reviewed_at, reviewed_by';
const OVERRIDE_COLUMNS = [
  'override_name', 'override_street', 'override_city', 'override_state', 'override_zipcode',
  'override_lat', 'override_lng', 'override_serves_area', 'override_phone_e164',
  'override_website', 'override_source', 'override_updated_at',
].join(', ');
const FULL_COLUMNS = `${REPORT_COLUMNS}, ${OVERRIDE_COLUMNS}`;

const CLEAR_OVERRIDE_FIELDS = {
  override_name: null,
  override_street: null,
  override_city: null,
  override_state: null,
  override_zipcode: null,
  override_lat: null,
  override_lng: null,
  override_serves_area: null,
  override_phone_e164: null,
  override_website: null,
  override_source: null,
  override_updated_at: null,
};

function formatOverride(row) {
  if (!row || !row.override_source) return null;
  return {
    pantopus_id: row.pantopus_id,
    name: row.override_name ?? null,
    street: row.override_street ?? null,
    city: row.override_city ?? null,
    state: row.override_state ?? null,
    zipcode: row.override_zipcode ?? null,
    lat: row.override_lat ?? null,
    lng: row.override_lng ?? null,
    serves_area: typeof row.override_serves_area === 'boolean' ? row.override_serves_area : null,
    phone_e164: row.override_phone_e164 ?? null,
    website: row.override_website ?? null,
    source: row.override_source,
    source_report_id: row.id || null,
    note: row.note ?? null,
    updated_at: row.override_updated_at || row.reviewed_at || null,
    updated_by: row.reviewed_by || null,
  };
}

function trimString(value, maxLen) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) return { error: `Value exceeds ${maxLen} characters` };
  return trimmed;
}

/**
 * Validate an admin override payload and auto-geocode `(street, city, state, zipcode)` via Pantopus's
 * Address Registry when `lat`/`lng` are omitted (and `serves_area` is not `true`).
 */
async function validateAndPrepareOverride(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { status: 400, error: 'Override payload must be an object', code: 'invalid_override' };
  }

  const name = trimString(raw.name, 200);
  if (name?.error) return { status: 400, error: `name: ${name.error}`, code: 'invalid_override' };

  const street = trimString(raw.street, 200);
  if (street?.error) return { status: 400, error: `street: ${street.error}`, code: 'invalid_override' };

  const city = trimString(raw.city, 120);
  if (city?.error) return { status: 400, error: `city: ${city.error}`, code: 'invalid_override' };

  let state = null;
  if (raw.state !== undefined && raw.state !== null && String(raw.state).trim() !== '') {
    state = String(raw.state).trim().toUpperCase();
    if (!STATE_RE.test(state)) {
      return { status: 400, error: 'state must be a two-letter US state code', code: 'invalid_override' };
    }
  }

  let zipcode = null;
  if (raw.zipcode !== undefined && raw.zipcode !== null && String(raw.zipcode).trim() !== '') {
    zipcode = String(raw.zipcode).trim();
    if (!ZIP_RE.test(zipcode)) {
      return { status: 400, error: 'zipcode must be a 5-digit ZIP code', code: 'invalid_override' };
    }
  }

  const hasLat = raw.lat !== undefined && raw.lat !== null && raw.lat !== '';
  const hasLng = raw.lng !== undefined && raw.lng !== null && raw.lng !== '';
  if (hasLat !== hasLng) {
    return { status: 400, error: 'lat and lng must be provided together', code: 'invalid_override' };
  }
  let lat = null;
  let lng = null;
  if (hasLat) {
    lat = Number(raw.lat);
    lng = Number(raw.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return { status: 400, error: 'lat must be in [-90, 90] and lng in [-180, 180]', code: 'invalid_override' };
    }
  }

  let servesArea = null;
  if (raw.serves_area !== undefined && raw.serves_area !== null) {
    if (typeof raw.serves_area !== 'boolean') {
      return { status: 400, error: 'serves_area must be a boolean', code: 'invalid_override' };
    }
    servesArea = raw.serves_area;
  }

  let phoneE164 = null;
  if (raw.phone_e164 !== undefined && raw.phone_e164 !== null && String(raw.phone_e164).trim() !== '') {
    const normalized = normalizeUsNumber(String(raw.phone_e164)) || String(raw.phone_e164).trim();
    if (!E164_RE.test(normalized)) {
      return { status: 400, error: 'phone_e164 must be a valid US E.164 phone number (+1XXXXXXXXXX)', code: 'invalid_override' };
    }
    phoneE164 = normalized;
  }

  let website = null;
  if (raw.website !== undefined && raw.website !== null && String(raw.website).trim() !== '') {
    const trimmed = String(raw.website).trim();
    if (trimmed.length > 500 || !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed)) {
      return { status: 400, error: 'website must be an http(s) URL up to 500 characters', code: 'invalid_override' };
    }
    website = trimmed;
  }

  const note = trimString(raw.note, 1000);
  if (note?.error) return { status: 400, error: `note: ${note.error}`, code: 'invalid_override' };

  const hasSubstantive = [name, street, city, state, zipcode, lat, servesArea, phoneE164, website]
    .some((v) => v !== null && v !== undefined);
  if (!hasSubstantive) {
    return { status: 400, error: 'At least one override field is required', code: 'invalid_override' };
  }

  // Auto-geocode via Pantopus's Address Registry when a street address is provided without coordinates.
  if (street && city && state && lat === null && lng === null && servesArea !== true) {
    let geo = null;
    try {
      geo = await addressRegistry.lookupQuickly(
        { line1: street, city, state, zip: zipcode || undefined },
        { serves: () => true },
      );
    } catch (err) {
      logger.warn('admin.business_listing_override_geocode_failed', { error: err.message });
    }
    const point = (geo && (geo.match === 'exact' || geo.match === 'building_only') && Array.isArray(geo.record?.point))
      ? geo.record.point
      : null;
    if (point && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))) {
      lng = Number(point[0]);
      lat = Number(point[1]);
    } else {
      return {
        status: 422,
        error: 'Address could not be geocoded automatically; provide lat and lng.',
        code: 'geocode_required',
      };
    }
  }

  return {
    fields: {
      override_name: name,
      override_street: street,
      override_city: city,
      override_state: state,
      override_zipcode: zipcode,
      override_lat: lat,
      override_lng: lng,
      override_serves_area: servesArea,
      override_phone_e164: phoneE164,
      override_website: website,
    },
    note,
  };
}

async function clearPreviousOverrides(pantopusId, excludeReportId = null) {
  let query = supabaseAdmin.from('BusinessListingReport')
    .update(CLEAR_OVERRIDE_FIELDS)
    .eq('pantopus_id', pantopusId)
    .eq('status', 'accepted')
    .not('override_source', 'is', null);
  if (excludeReportId) query = query.neq('id', excludeReportId);
  const { error } = await query;
  if (error) throw error;
}

// ── Reports queue ────────────────────────────────────────────────────────────

router.get('/', async (req, res) => {
  try {
    const status = STATUSES.has(String(req.query.status)) ? String(req.query.status) : 'open';
    const { data, error } = await supabaseAdmin.from('BusinessListingReport').select(FULL_COLUMNS)
      .eq('status', status).order('created_at', { ascending: status === 'open' }).limit(200);
    if (error) throw error;
    const osmFallback = require('../services/businessMap/osmFallback');
    const listings = {};
    for (const id of new Set((data || []).map((r) => r.pantopus_id))) {
      let place = null;
      if (osmFallback.parseOsmListingId(id)) {
        place = await osmFallback.getOsmListing(id);
      } else if (submissions.isSubmissionId(id)) {
        place = await submissions.getApprovedSubmission(id);
      } else {
        place = await catalog.byId(id);
      }
      listings[id] = place ? {
        name: place.name, category: place.category, city: place.city, state: place.state,
        serves_area: Boolean(place.home_like),
      } : null;
    }
    return res.json({
      reports: (data || []).map((r) => ({
        id: r.id,
        pantopus_id: r.pantopus_id,
        reporter_user_id: r.reporter_user_id,
        kind: r.kind,
        note: r.note,
        status: r.status,
        created_at: r.created_at,
        reviewed_at: r.reviewed_at,
        reviewed_by: r.reviewed_by,
        override: formatOverride(r),
        listing: listings[r.pantopus_id] || null,
      })),
    });
  } catch (err) {
    logger.error('admin.business_listing_reports_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to load reports' });
  }
});

router.post('/:reportId/accept', async (req, res) => {
  if (!UUID.test(req.params.reportId)) return res.status(400).json({ error: 'Invalid report id' });
  try {
    const hasOverride = req.body && typeof req.body === 'object' && req.body.override != null;
    let prepared = null;
    if (hasOverride) {
      prepared = await validateAndPrepareOverride(req.body.override);
      if (prepared.error) return res.status(prepared.status).json({ error: prepared.error, code: prepared.code });
    }

    const now = new Date().toISOString();
    const update = {
      status: 'accepted',
      reviewed_at: now,
      reviewed_by: req.user.id,
      ...(prepared ? {
        ...prepared.fields,
        override_source: 'report',
        override_updated_at: now,
        ...(prepared.note !== null ? { note: prepared.note } : {}),
      } : {}),
    };

    const { data, error } = await supabaseAdmin.from('BusinessListingReport')
      .update(update)
      .eq('id', req.params.reportId)
      .eq('status', 'open')
      .select(FULL_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'No open report with that id' });

    if (prepared) {
      await clearPreviousOverrides(data.pantopus_id, data.id);
    }

    exclusions.invalidate(data.pantopus_id);
    logger.info('admin.business_listing_report_decided', {
      report_id: data.id, status: 'accepted', kind: data.kind, has_override: Boolean(prepared),
    });
    const report = {
      id: data.id,
      pantopus_id: data.pantopus_id,
      reporter_user_id: data.reporter_user_id,
      kind: data.kind,
      note: data.note,
      status: data.status,
      created_at: data.created_at,
      reviewed_at: data.reviewed_at,
      reviewed_by: data.reviewed_by,
    };
    return res.json(prepared ? { report, override: formatOverride(data) } : { report });
  } catch (err) {
    logger.error('admin.business_listing_report_decide_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to update the report' });
  }
});

router.post('/:reportId/reject', async (req, res) => {
  if (!UUID.test(req.params.reportId)) return res.status(400).json({ error: 'Invalid report id' });
  try {
    const { data, error } = await supabaseAdmin.from('BusinessListingReport')
      .update({ status: 'rejected', reviewed_at: new Date().toISOString(), reviewed_by: req.user.id })
      .eq('id', req.params.reportId)
      .eq('status', 'open')
      .select(REPORT_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'No open report with that id' });
    exclusions.invalidate(data.pantopus_id);
    logger.info('admin.business_listing_report_decided', { report_id: data.id, status: 'rejected', kind: data.kind });
    return res.json({ report: data });
  } catch (err) {
    logger.error('admin.business_listing_report_decide_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to update the report' });
  }
});

// ── Direct admin override CRUD (/api/admin/business-listing-overrides) ──────

overridesRouter.get('/', async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '100'), 10) || 100, 1), 200);
    const offset = Math.max(Number.parseInt(String(req.query.offset || '0'), 10) || 0, 0);
    const { data, error } = await supabaseAdmin.from('BusinessListingReport')
      .select(FULL_COLUMNS)
      .eq('status', 'accepted')
      .not('override_source', 'is', null)
      .order('override_updated_at', { ascending: false, nullsFirst: false })
      .order('reviewed_at', { ascending: false, nullsFirst: false })
      .range(offset, offset + limit - 1);
    if (error) throw error;
    const seen = new Set();
    const overrides = [];
    for (const row of data || []) {
      if (seen.has(row.pantopus_id)) continue;
      seen.add(row.pantopus_id);
      const formatted = formatOverride(row);
      if (formatted) overrides.push(formatted);
    }
    return res.json({ overrides });
  } catch (err) {
    logger.error('admin.business_listing_overrides_list_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to load overrides' });
  }
});

overridesRouter.put('/:pantopusId', async (req, res) => {
  const requestedId = String(req.params.pantopusId || '').trim();
  if (!PANTOPUS_ID.test(requestedId)) {
    return res.status(400).json({ error: 'Invalid pantopus_id', code: 'invalid_id' });
  }
  try {
    const payload = req.body && typeof req.body === 'object' && req.body.override && typeof req.body.override === 'object'
      ? req.body.override
      : req.body;
    const prepared = await validateAndPrepareOverride(payload);
    if (prepared.error) return res.status(prepared.status).json({ error: prepared.error, code: prepared.code });

    // Resolve aliases when the catalog is loaded so the override attaches to the canonical live id.
    const place = await catalog.byId(requestedId);
    const liveId = place?.pantopus_id || requestedId;

    const now = new Date().toISOString();
    const { data: existing, error: findError } = await supabaseAdmin.from('BusinessListingReport')
      .select('id')
      .eq('pantopus_id', liveId)
      .eq('status', 'accepted')
      .not('override_source', 'is', null)
      .order('override_updated_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (findError) throw findError;

    let saved;
    if (existing?.id) {
      const { data, error } = await supabaseAdmin.from('BusinessListingReport')
        .update({
          ...prepared.fields,
          override_source: 'admin',
          override_updated_at: now,
          reviewed_at: now,
          reviewed_by: req.user.id,
          ...(prepared.note !== null ? { note: prepared.note } : {}),
        })
        .eq('id', existing.id)
        .select(FULL_COLUMNS)
        .single();
      if (error) throw error;
      saved = data;
      await clearPreviousOverrides(liveId, saved.id);
    } else {
      const { data, error } = await supabaseAdmin.from('BusinessListingReport')
        .insert({
          pantopus_id: liveId,
          reporter_user_id: req.user.id,
          kind: 'wrong_place',
          note: prepared.note,
          status: 'accepted',
          reviewed_at: now,
          reviewed_by: req.user.id,
          ...prepared.fields,
          override_source: 'admin',
          override_updated_at: now,
        })
        .select(FULL_COLUMNS)
        .single();
      if (error) throw error;
      saved = data;
    }

    exclusions.invalidate(liveId);
    if (liveId !== requestedId) exclusions.invalidate(requestedId);
    logger.info('admin.business_listing_override_saved', { pantopus_id: liveId, source: 'admin' });
    return res.json({ override: formatOverride(saved) });
  } catch (err) {
    logger.error('admin.business_listing_override_save_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to save override' });
  }
});

overridesRouter.delete('/:pantopusId', async (req, res) => {
  const requestedId = String(req.params.pantopusId || '').trim();
  if (!PANTOPUS_ID.test(requestedId)) {
    return res.status(400).json({ error: 'Invalid pantopus_id', code: 'invalid_id' });
  }
  try {
    const place = await catalog.byId(requestedId);
    const ids = [...new Set([requestedId, place?.pantopus_id].filter(Boolean))];
    const { error } = await supabaseAdmin.from('BusinessListingReport')
      .update(CLEAR_OVERRIDE_FIELDS)
      .in('pantopus_id', ids)
      .eq('status', 'accepted')
      .not('override_source', 'is', null);
    if (error) throw error;
    for (const id of ids) exclusions.invalidate(id);
    logger.info('admin.business_listing_override_deleted', { pantopus_id: ids[0] });
    return res.json({ deleted: true });
  } catch (err) {
    logger.error('admin.business_listing_override_delete_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to delete override' });
  }
});

// ── Neighbor Business Submissions queue (Step 6a) ────────────────────────────

submissionsRouter.get('/', async (req, res) => {
  try {
    const status = SUBMISSION_STATUSES.has(String(req.query.status)) ? String(req.query.status) : 'open';
    const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit || '100'), 10) || 100));
    const { data, error } = await supabaseAdmin
      .from('BusinessListingSubmission')
      .select(submissions.SUBMISSION_COLUMNS)
      .eq('status', status)
      .order('created_at', { ascending: status === 'open' })
      .limit(limit);
    if (error) throw error;
    return res.json({ submissions: data || [] });
  } catch (err) {
    logger.error('admin.business_listing_submissions_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to load submissions' });
  }
});

submissionsRouter.post('/:submissionId/approve', async (req, res) => {
  if (!UUID.test(req.params.submissionId)) return res.status(400).json({ error: 'Invalid submission id' });
  try {
    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from('BusinessListingSubmission')
      .update({ status: 'approved', reviewed_at: now, reviewed_by: req.user.id })
      .eq('id', req.params.submissionId)
      .eq('status', 'open')
      .select(submissions.SUBMISSION_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'No open submission with that id' });
    exclusions.invalidate(data.pantopus_id);
    logger.info('admin.business_listing_submission_decided', {
      submission_id: data.id, pantopus_id: data.pantopus_id, status: 'approved',
    });
    return res.json({ submission: data });
  } catch (err) {
    logger.error('admin.business_listing_submission_approve_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to approve submission' });
  }
});

submissionsRouter.post('/:submissionId/reject', async (req, res) => {
  if (!UUID.test(req.params.submissionId)) return res.status(400).json({ error: 'Invalid submission id' });
  try {
    const now = new Date().toISOString();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const note = body.note == null ? undefined : String(body.note).trim().slice(0, 500) || null;
    const update = {
      status: 'rejected',
      reviewed_at: now,
      reviewed_by: req.user.id,
      ...(note !== undefined ? { note } : {}),
    };
    const { data, error } = await supabaseAdmin
      .from('BusinessListingSubmission')
      .update(update)
      .eq('id', req.params.submissionId)
      .in('status', ['open', 'approved'])
      .select(submissions.SUBMISSION_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'No open or approved submission with that id' });
    exclusions.invalidate(data.pantopus_id);
    logger.info('admin.business_listing_submission_decided', {
      submission_id: data.id, pantopus_id: data.pantopus_id, status: 'rejected',
    });
    return res.json({ submission: data });
  } catch (err) {
    logger.error('admin.business_listing_submission_reject_failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to reject submission' });
  }
});

router.overridesRouter = overridesRouter;
router.submissionsRouter = submissionsRouter;
module.exports = router;
