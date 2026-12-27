// ============================================================
// PLACE INTELLIGENCE ROUTES
//
// GET  /api/homes/:id/intelligence   — the Place dashboard contract
//      (the PlaceIntelligence section envelopes, W0.1) for a claimed home.
// GET  /api/homes/:id/around         — Around you: local headlines for the
//      Home's area (Today's second half).
// GET  /api/homes/:id/changes        — what changed since the viewer's last
//      look at this Home's Place ("Worth a look").
// PUT  /api/homes/:id/systems/:key   — record what the household knows
//      about a building system (the Systems Ledger correction path).
//
// Mounted at /api/homes BEFORE the generic home router so the
// two-segment `/:id/intelligence` path resolves here. Thin by design:
// auth + permission gate, then delegate composition to the service.
// ============================================================

const express = require('express');
const Joi = require('joi');
const router = express.Router();

const verifyToken = require('../middleware/verifyToken');
const { checkHomePermission } = require('../utils/homePermissions');
const { clientSurface } = require('../utils/clientSurface');
const placeIntelligenceService = require('../services/placeIntelligenceService');
const { wantsRecordVocabulary } = require('../services/recordVocabulary');
const featureFlagService = require('../services/featureFlagService');
const { recordSystem, SYSTEM_KEYS } = require('../services/homeSystemsService');
const { PLACE_SECTION_IDS } = require('../serializers/placeIntelligenceSerializer');
const logger = require('../utils/logger');
const homeListService = require('../services/homeListService');
const homeChanges = require('../services/place/homeChanges');
const { stableEtag } = require('../utils/stableEtag');
const supabaseAdmin = require('../config/supabaseAdmin');
const { aroundYou, listQuery } = require('../services/aroundYouService');

const VALID_SECTION_IDS = new Set(PLACE_SECTION_IDS);

// A malformed Home id is a 400, as on GET /api/homes/:id, not a failed
// permission lookup reported as a 500.
const isHomeId = (id) => !Joi.string().uuid().validate(id).error;

// `?sections=weather,flood` → validated id array (lazy section load),
// null when the param is absent/empty (⇒ compose the full launch set).
// Unknown ids are a 400 — a typo'd subset should fail loudly, not
// silently return the wrong payload.
function parseSectionsParam(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return { sectionIds: null };
  const ids = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
  if (!ids.length) return { sectionIds: null };
  const unknown = ids.filter((id) => !VALID_SECTION_IDS.has(id));
  if (unknown.length) return { error: `Unknown section id(s): ${unknown.join(', ')}` };
  return { sectionIds: ids };
}

// Ballot (docs/ballot-implementation-plan-2026-09-24.md): a client that
// understands the Ballot payload says so with `ballot=1`; the user must also
// have `ballot_p0`. Decided once per request from the signed-in user (no User
// read), so an app without Ballot never sees Ballot fields and a request that
// cannot have them costs nothing extra.
async function ballotOptIn(req) {
  if (req.query.ballot !== '1') return false;
  return featureFlagService.isFeatureEnabled('ballot_p0', req.user);
}

// GET /api/homes/:id/intelligence[?sections=a,b,c][&ballot=1][&vocabulary=2]
router.get('/:id/intelligence', verifyToken, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;
  if (!isHomeId(id)) return res.status(400).json({ error: 'Invalid Home id' });
  try {
    const { sectionIds, error: sectionsError } = parseSectionsParam(req.query.sections);
    if (sectionsError) {
      return res.status(400).json({ error: sectionsError });
    }

    // The Home row is read alongside the access check and used only once access holds,
    // with the property record's columns when a requested section reads them.
    const homeRead = placeIntelligenceService.readHome(id, { sectionIds });
    const ownershipPendingRead = placeIntelligenceService.hasPendingOwnership(id, userId);
    const reader = await placeIntelligenceService.readAccess(id, userId);
    if (!reader) {
      return res.status(403).json({ error: 'You do not have access to this place.' });
    }
    const { access, privateSetup, claimant } = reader;

    // Preserve the denied general access object: a private creator and a
    // claimant receive T1 public readings, never shared household/verification authority.
    const intelligence = await placeIntelligenceService.composeHomeIntelligence({
      homeId: id,
      userId,
      access,
      sectionIds,
      ballot: await ballotOptIn(req),
      wantsRecordVocabulary: wantsRecordVocabulary(req),
      homeRead,
      claimant,
      ownershipPendingRead,
      surface: clientSurface(req),
    });
    if (privateSetup && JSON.stringify(await homeListService.readAccessState(id, userId)) !== JSON.stringify(privateSetup)) {
      throw Object.assign(new Error('Home access changed while loading. Please retry.'), { code: 'HOME_LIST_ACCESS_CHANGED', statusCode: 503 });
    }
    if (!intelligence) {
      return res.status(404).json({ error: 'Home not found' });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    // Unchanged sections answer 304: the ETag leaves out when they were built.
    res.setHeader('ETag', stableEtag(intelligence));
    return res.json(intelligence);
  } catch (err) {
    logger.error('Place intelligence error', { error: err.message, homeId: id });
    if (['HOME_LIST_UNAVAILABLE', 'HOME_LIST_ACCESS_CHANGED'].includes(err.code)) return homeListService.sendError(res, err);
    return res.status(500).json({ error: 'Failed to load place intelligence' });
  }
});

// GET /api/homes/:id/around — Around you (Today's second half) for this Home: local headlines that link to their
// outlets (services/aroundYouService.js). Anyone who can read the Home's Today can read it; `available` false means
// the apps show no switch. ?list=<all|talked|a topic>&before=<next> reads a list behind the first page.
router.get('/:id/around', verifyToken, async (req, res) => {
  const { id } = req.params;
  if (!isHomeId(id)) return res.status(400).json({ error: 'Invalid Home id' });
  try {
    const [reader, home] = await Promise.all([
      placeIntelligenceService.readAccess(id, req.user.id),
      supabaseAdmin.from('Home').select('map_center_lat, map_center_lng, city, state').eq('id', id).maybeSingle(),
    ]);
    if (!reader) return res.status(403).json({ error: 'You do not have access to this place.' });
    if (home.error) throw home.error;
    if (!home.data) return res.status(404).json({ error: 'Home not found' });
    res.setHeader('Cache-Control', 'private, no-store');
    // The Home's town names the Around you edition ("Camas, WA Edition"); never its street.
    const town = home.data.city && home.data.state ? `${home.data.city}, ${home.data.state}` : null;
    return res.json(await aroundYou({
      latitude: home.data.map_center_lat, longitude: home.data.map_center_lng, town, userId: req.user.id,
      ...listQuery(req.query),
    }));
  } catch (err) {
    logger.error('Around you error', { error: err.message, homeId: id });
    return res.status(500).json({ error: 'Failed to load what is around this place' });
  }
});

// GET /api/homes/:id/changes?since=<ISO-8601> — what changed at this Home since
// the viewer last looked at its Place (services/place/homeChanges.js). Anyone
// who can read this Home's Place may ask; what they get follows their access.
router.get('/:id/changes', verifyToken, async (req, res) => {
  const { id } = req.params;
  if (!isHomeId(id)) return res.status(400).json({ error: 'Invalid Home id' });
  try {
    const homeRead = placeIntelligenceService.readHome(id);
    const reader = await placeIntelligenceService.readAccess(id, req.user.id);
    if (!reader) {
      return res.status(403).json({ error: 'You do not have access to this place.' });
    }
    const { data: home, error } = await homeRead;
    if (error) throw error;
    if (!home) return res.status(404).json({ error: 'Home not found' });
    const changes = await homeChanges.changesSince({ home, userId: req.user.id, reader, since: req.query.since });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(changes);
  } catch (err) {
    logger.error('Place changes error', { error: err.message, homeId: id });
    if (['HOME_LIST_UNAVAILABLE', 'HOME_LIST_ACCESS_CHANGED'].includes(err.code)) return homeListService.sendError(res, err);
    return res.status(500).json({ error: 'Failed to load changes' });
  }
});

// PUT /api/homes/:id/systems/:key — "it was replaced".
//
// The correction path for the Systems Ledger. Deliberately a plain write
// with no transaction attached: a household must be able to fix their own
// record without being routed through the marketplace first. A model that
// turns a tile red and then makes you hire someone to clear it is a
// scare-and-sell engine, not a record.
router.put('/:id/systems/:key', verifyToken, async (req, res) => {
  const { id, key } = req.params;
  const userId = req.user.id;
  if (!isHomeId(id)) return res.status(400).json({ error: 'Invalid Home id' });

  try {
    if (!SYSTEM_KEYS.includes(key)) {
      return res.status(400).json({ error: `Unknown system: ${key}` });
    }

    // Band C is the household's own record. Reading needs membership;
    // WRITING needs edit rights — `checkHomePermission` with no permission
    // argument short-circuits to bare membership, which would let a guest
    // or restricted member rewrite the ledger. Every comparable per-home
    // write in routes/home.js passes an explicit permission.
    const access = await checkHomePermission(id, userId, 'home.edit');
    if (!access.hasAccess) {
      return res.status(403).json({ error: 'You do not have access to this place.' });
    }

    const body = req.body || {};
    const hasYear = Object.prototype.hasOwnProperty.call(body, 'installed_year');
    if (!hasYear) {
      return res.status(400).json({ error: 'installed_year is required (null clears it).' });
    }

    const result = await recordSystem({
      homeId: id,
      systemKey: key,
      installedYear: body.installed_year,
      // Always 'resident' here: this endpoint is the household speaking.
      // Derived sources write through the service, never through the API.
      source: 'resident',
      userId,
    });

    if (!result.ok) {
      if (result.reason === 'invalid_year') {
        return res.status(400).json({ error: 'That year does not look right.' });
      }
      if (result.reason === 'invalid_system') {
        return res.status(400).json({ error: `Unknown system: ${key}` });
      }
      return res.status(500).json({ error: 'Failed to save.' });
    }

    return res.json({ ok: true });
  } catch (err) {
    logger.error('Place systems write error', { error: err.message, homeId: id, key });
    return res.status(500).json({ error: 'Failed to save.' });
  }
});

module.exports = router;
