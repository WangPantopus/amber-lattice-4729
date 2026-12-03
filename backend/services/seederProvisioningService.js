/**
 * Around you regions: which outlets are read for which places (the content seeder's regions, seeder_config).
 *
 * Since the Around you Magazine build (December 2, 2026; contract ~/pantopus-around-you/magazine/CONTRACT.md) every US
 * point is read through four tiers, resolved from bundled Census files (services/aroundYou/geoResolver.js): its place,
 * its county, its Census metro or micro area, and its state. This service makes those regions:
 *
 *  - State regions, one per state and DC (`state:XX`, region id `state_xx`), each reading the state's capitol outlet
 *    (services/aroundYou/stateOutlets.js) once for everyone in the state. A rule turns the feed on (auto_approved,
 *    open licence) after a live check through the fetch guard and the site's robots.txt; a feed that does not read
 *    waits, paused, for the next check. ensureStateRegions() runs from the feeds job once a day.
 *  - Metro regions (`metro:<CBSA>`, region id `metro_<cbsa>`), made when a county in the metro gets its region. Their
 *    outlets come from the bundled directories and the GDELT backstop (services/aroundYou/directories, feeds/gdelt).
 *  - Place regions (`place:<GEOID>`, region id like `camas_wa`): a town with sources of its own (its government's news
 *    and calendars, its school district's, its library's), made by the civic discovery when it finds them
 *    (feeds/civicPlus.js), centred on the town's Census point with a circle as wide as the town. People inside it read
 *    the town first, then its county.
 *  - County regions (`county:<fips>`, region id like `travis_county_tx`): one per county, centred on the county's
 *    Census internal point (never a person's point) and wide enough to hold the whole county, with weather alerts,
 *    earthquakes, seasonal notes and local history. The source finder (services/aroundYou/sourceFinder.js) then looks
 *    for the county's own news and calendars; the hourly feeds job hands it new regions, keyed by the region alone.
 *    A region from before the tiers that already sits in the county is keyed to it instead of a second one being
 *    made ("no more duplicate 25 km circles inside one county").
 *
 * Triggers: PUT /api/location, a new Home and POST /api/saved-places call ensureRegionCoverage with the point, which is
 * used once, in memory, to find the county; POST /api/saved-places/area/around calls ensureCountyCoverage with the
 * public county code only. Nothing here stores or logs a point or a person.
 *
 * A region made or keyed here is visible at once in this process (the region caches are cleared); other processes
 * read it within five minutes.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const geoResolver = require('./aroundYou/geoResolver');
const { STATE_OUTLETS, stateOutlet, stateExtras, termsForbid } = require('./aroundYou/stateOutlets');
const { RECALL_SOURCES } = require('./aroundYou/feeds/recalls');

// Earth radius in meters
const EARTH_RADIUS_M = 6_371_000;

// Default radius for regions made before the tiers (and the circle code that still reads them)
const DEFAULT_RADIUS_M = 25_000;

// Cooldown: don't re-check provisioning for the same person, or the same county, within this window
const PROVISION_CHECK_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour
const COUNTY_CHECK_COOLDOWN_MS = 10 * 60 * 1000;
// A state's feed that did not read is checked again after this long.
const STATE_RECHECK_MS = 24 * 60 * 60 * 1000;

// Simple in-memory caches to avoid spamming DB checks on every location update (never stored, never logged)
const _recentChecks = new Map(); // userId -> timestamp
const _recentCounties = new Map(); // county fips -> timestamp
const _countyRuns = new Map(); // county fips -> the run in flight

const REGION_COLUMNS = 'region, active, geo_tier, geo_key, metro_code, state, county_fips, county_name, lat, lng, '
  + 'radius_meters, display_name, provisioned_by, created_at';

function hasUsableCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    !(Number(latitude) === 0 && Number(longitude) === 0);
}

/**
 * Haversine distance in meters between two lat/lng points.
 */
function haversineM(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Keep the existing export for callers; the implementation uses timezone polygons.
const { timezoneFromCoordinates: timezoneFromLng } = require('../utils/timezone');
const { stateName } = require('../utils/usState');

/**
 * Create a URL-safe region slug from city + state.
 * e.g. "Miami, FL" -> "miami_fl"
 */
function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function forgetCooldowns(map, windowMs) {
  if (map.size <= 10_000) return;
  const cutoff = Date.now() - windowMs;
  for (const [key, ts] of map) {
    if (ts < cutoff) map.delete(key);
  }
}

// The regions changed: every process reads them again (this one now, the others within half a minute: the changed
// regions' updated_at moves, see geoResolver.touchRegions), and Around you's pages follow.
function afterRegionChange(regionIds = []) {
  if (regionIds.length) {
    geoResolver.touchRegions(regionIds).catch((err) => logger.warn('Around you regions not touched', { error: err.message }));
  } else {
    geoResolver.resetRegionCache();
  }
  try {
    // Required here, not at the top: aroundYouService requires this file.
    require('./aroundYouService').resetAroundYouCache();
  } catch (err) {
    logger.warn('Around you cache not reset', { error: err.message });
  }
}

let curatorCache = null;
async function curatorUserId() {
  if (curatorCache) return curatorCache;
  const { data, error } = await supabaseAdmin
    .from('User')
    .select('id')
    .eq('account_type', 'curator')
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  curatorCache = data?.id || null;
  return curatorCache;
}

async function regionByKey(geoKey) {
  const { data, error } = await supabaseAdmin.from('seeder_config').select(REGION_COLUMNS).eq('geo_key', geoKey).maybeSingle();
  if (error) throw error;
  return data || null;
}

async function regionById(regionId) {
  const { data, error } = await supabaseAdmin.from('seeder_config').select(REGION_COLUMNS).eq('region', regionId).maybeSingle();
  if (error) throw error;
  return data || null;
}

// A region id nobody has: the slug, else the slug with the key's code.
async function freeRegionId(base, code) {
  if (!(await regionById(base))) return base;
  const second = `${base}_${code}`;
  if (!(await regionById(second))) return second;
  return `${second}_${Date.now().toString(36)}`;
}

/**
 * Inserts a keyed region. Two requests for the same key at once make one region: the second insert breaks the unique
 * key, and the region the first one made is read back. Resolves to { row, made }.
 */
async function insertRegion(row) {
  const { data, error } = await supabaseAdmin.from('seeder_config').insert(row).select(REGION_COLUMNS).single();
  if (!error) return { row: data, made: true };
  if (error.code === '23505') {
    const existing = await regionByKey(row.geo_key);
    if (existing) return { row: existing, made: false };
  }
  throw error;
}

// Sources a region starts with. A source already there (perhaps turned off by a reviewer) is left as it is.
async function addSources(regionId, sources) {
  let failed = 0;
  for (const src of sources) {
    const { error } = await supabaseAdmin
      .from('seeder_sources')
      .upsert({ ...src, region: regionId }, { onConflict: 'source_id,region', ignoreDuplicates: true });
    if (error) {
      failed += 1;
      logger.warn('Failed to create source', { sourceId: src.source_id, regionId, error: error.message });
    }
  }
  return failed;
}

// What every county region reads: weather alerts and earthquakes at the county's internal point (public data, never
// a person's point), the seasonal notes and the county's local history.
function countySources(regionId, county) {
  const point = `${county.lat},${county.lng}`;
  const historyKeywords = [county.name, stateName(county.state)].filter(Boolean).join(',');
  return [
    {
      source_id: `nws_alerts:${regionId}`, source_type: 'nws_alerts', url: point, category: 'weather',
      display_name: 'NWS Weather Alerts', active: true, priority: 1, rights_tier: 'civic_full',
    },
    {
      source_id: `usgs_earthquakes:${regionId}`, source_type: 'usgs_earthquakes', url: point, category: 'earthquake',
      display_name: 'USGS Earthquakes', active: true, priority: 1, rights_tier: 'civic_full',
    },
    // No Google News search (2026-11-24): a region's own outlets come from the source finder and the directories.
    {
      source_id: `seasonal:${regionId}`, source_type: 'seasonal', url: null, category: 'seasonal',
      display_name: 'Pantopus Seasonal', active: true, priority: 2,
    },
    // Local history: keyless (Wikimedia REST); each post links its article.
    ...(historyKeywords ? [{
      source_id: `on_this_day:${regionId}`, source_type: 'on_this_day', url: historyKeywords, category: 'history',
      display_name: 'On This Day (Wikipedia)', active: true, priority: 2, rights_tier: 'open_license',
    }] : []),
  ];
}

// The public-safety feeds every county region reads (countySources): weather alerts and earthquakes at the county's
// internal point. A region from before the tiers that became its county's region keeps its own sources and gains the
// ones it lacks (Clark County's had no earthquake feed); a kind it already reads under any id, on or off, is left as it
// is, so nothing is doubled and a person's "off" stands. Resolves to how many were added.
const COUNTY_SAFETY_TYPES = Object.freeze(['nws_alerts', 'usgs_earthquakes']);

async function addMissingSafetySources(regionId, county, have = null) {
  let kinds = have;
  if (!kinds) {
    const { data, error } = await supabaseAdmin.from('seeder_sources').select('source_type')
      .eq('region', regionId).in('source_type', COUNTY_SAFETY_TYPES);
    if (error) throw error;
    kinds = new Set((data || []).map((row) => row.source_type));
  }
  const missing = countySources(regionId, county)
    .filter((source) => COUNTY_SAFETY_TYPES.includes(source.source_type) && !kinds.has(source.source_type));
  if (!missing.length) return 0;
  const added = missing.length - await addSources(regionId, missing);
  if (added) {
    afterRegionChange([regionId]);
    logger.info('Around you county safety feeds added', { region: regionId, sources: missing.map((source) => source.source_id) });
  }
  return added;
}

// Sources a rule turns on (recalls for a state, GDELT for a metro). One already there, perhaps turned off by a person,
// is left as it is.
async function ensureRuleSources(regionId, sources) {
  const now = new Date().toISOString();
  return addSources(regionId, sources.map((source) => ({
    active: true,
    auto_approved: true,
    review_state: 'approved',
    access: 'free',
    ...source,
    check_note: JSON.stringify({ v: 1, status: 'proposed', checked_at: now, tier: 'A', gates: { rule: source.source_type } }),
  })));
}

// A metro's discovery backstop (feeds/gdelt.js): the outlets' own headlines, brief-only.
function gdeltSource(regionId) {
  return {
    source_id: `gdelt:${regionId}`, source_type: 'gdelt', url: 'https://api.gdeltproject.org/api/v2/doc/doc',
    category: 'local_news', display_name: 'Local outlets (GDELT)', priority: 3, rights_tier: 'commercial_brief',
  };
}

// ── State regions ───────────────────────────────────────────────────────────

// DC has no States Newsroom outlet: The 51st, the District's nonprofit newsroom on its own government (its feed read
// through the fetch guard on 2026-12-02: 15 items, 4 in the last week, free). No licence offered, so its stories
// are brief-only.
const DC_OUTLET = Object.freeze({ name: 'The 51st', feed: 'https://51st.news/rss/', rights: 'commercial_brief' });

function stateFeed(code) {
  if (code === 'DC') return DC_OUTLET;
  const outlet = stateOutlet(code);
  // Brief-only, as every outlet's stories are: States Newsroom's outlets are CC BY-NC-ND 4.0 (not for commercial use),
  // and the partners that allow commercial republication allow it word for word only (licences read December 3, 2026;
  // see sourceHealth.js).
  return outlet ? { ...outlet, rights: 'commercial_brief' } : null;
}

/** The states (and DC) that get a state region: those with a capitol outlet. */
function stateRegionCodes() {
  return [...Object.keys(STATE_OUTLETS), 'DC'].sort();
}

// The time zone a whole state's (or metro's) stories are dated in: the zone at the county point nearest the area's
// centre, since the centre itself can be at sea (Hawaii's is between the islands).
function areaTimezone(lat, lng, stateCode) {
  const counties = geoResolver.countiesInState(stateCode);
  const nearest = counties.sort((a, b) => haversineM(lat, lng, a.lat, a.lng) - haversineM(lat, lng, b.lat, b.lng))[0];
  return nearest ? timezoneFromLng(nearest.lat, nearest.lng) : timezoneFromLng(lat, lng);
}

// A rule's live check of one feed: fetch guard, robots.txt, parses, has items. { ok, note }.
async function checkTierFeed({ name, feed, kind, stateCode }) {
  const { checkCandidate, robotsReader, noteFor } = require('./aroundYou/sourceFinder');
  const now = new Date();
  const candidate = { kind, name, home_page: '', feed_url: feed, why: 'Turned on by rule' };
  const place = { city: null, county: null, state: stateCode || null, stateName: stateCode ? stateName(stateCode) : null };
  const result = await checkCandidate(candidate, place, robotsReader(), now);
  const ok = result.status === 'proposed';
  // The same note the source finder writes, with the tier and the rule that decided (shown on /app/admin/sources).
  return { ok, result, note: noteFor(result, candidate, now, { tier: ok ? 'A' : 'none', gates: { rule: kind } }) };
}

function parsedNote(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/**
 * Makes sure one state's region exists and reads its outlet. Resolves to the region row, or null when the state has
 * no outlet or there is no curator account. `force` checks a paused feed again even if it was checked today.
 */
async function ensureStateRegion(code, { force = false } = {}) {
  const stateCode = String(code || '').trim().toUpperCase();
  const info = geoResolver.stateInfo(stateCode);
  const feed = stateFeed(stateCode);
  if (!info || !feed) return null;
  const geoKey = `state:${stateCode}`;
  let region = await regionByKey(geoKey);
  let made = false;
  if (!region) {
    const curator = await curatorUserId();
    if (!curator) {
      logger.error('No curator user found — cannot make a state region');
      return null;
    }
    const regionId = await freeRegionId(`state_${stateCode.toLowerCase()}`, stateCode.toLowerCase());
    ({ row: region, made } = await insertRegion({
      region: regionId,
      curator_user_id: curator,
      active: true,
      active_sources: [`rss:state_${stateCode.toLowerCase()}`],
      lat: info.lat,
      lng: info.lng,
      radius_meters: Math.max(info.radius_km, 1) * 1000,
      timezone: areaTimezone(info.lat, info.lng, stateCode),
      display_name: info.name,
      provisioned_by: 'tiers',
      geo_tier: 'state',
      geo_key: geoKey,
      state: stateCode,
      // A state has no county of its own, so the source finder never looks for one.
      sources_checked_at: new Date().toISOString(),
    }));
  }

  // Federal recalls for the state (feeds/recalls.js reads them once for the whole country): public record, on by rule.
  await ensureRuleSources(region.region, RECALL_SOURCES.map((source) => ({
    ...source, source_type: 'federal_recalls', category: 'safety', priority: 1, rights_tier: 'civic_full',
  })));

  // The state's other statewide sources (stateOutlets.js STATE_EXTRAS), each checked live before it is turned on.
  for (const extra of stateExtras(stateCode)) {
    await ensureCheckedFeed(region, {
      sourceId: `rss:${extra.id}`, name: extra.name, feed: extra.feed, rights: extra.rights || 'commercial_brief',
      kind: extra.kind || 'nonprofit_news', stateCode, force, paused: extra.paused,
    }).catch((err) => logger.warn('Around you state newsroom not checked', { region: region.region, source: extra.id, error: err.message }));
  }

  // The state's outlet: read once for the whole state.
  const sourceId = `rss:state_${stateCode.toLowerCase()}`;
  const { data: existing, error } = await supabaseAdmin.from('seeder_sources')
    .select('id, active, review_state, auto_approved, check_note, url')
    .eq('region', region.region).eq('source_id', sourceId).maybeSingle();
  if (error) throw error;
  const note = parsedNote(existing?.check_note);
  // An outlet its own terms keep us from reading (stateOutlets.js `paused`): written as paused by its terms, never read
  // and never turned on by a rule.
  if (feed.paused) {
    const outcome = await pauseByTerms(region, existing, {
      sourceId, name: feed.name, feed: feed.feed, rights: feed.rights, priority: 2, reason: feed.paused,
    });
    if (outcome !== 'paused' && made) afterRegionChange();
    return region;
  }
  const checkedRecently = note?.checked_at && Date.now() - Date.parse(note.checked_at) < STATE_RECHECK_MS;
  // A row a person turned off or decided on stays as they left it; a rule's paused row is checked again daily.
  const ruleOwned = !existing || (existing.auto_approved && !existing.active && existing.review_state === 'paused');
  if (existing?.active || !ruleOwned || (existing && checkedRecently && !force)) {
    if (existing?.active) await retireCopies(region.region, sourceId);
    if (made) afterRegionChange();
    return region;
  }
  const check = await checkTierFeed({ name: feed.name, feed: feed.feed, kind: 'state_outlet', stateCode });
  const row = {
    source_id: sourceId,
    source_type: 'rss',
    url: check.ok ? check.result.url : feed.feed,
    category: 'local_news',
    display_name: feed.name,
    region: region.region,
    active: check.ok,
    priority: 2,
    access: 'free',
    auto_approved: true,
    rights_tier: feed.rights,
    review_state: check.ok ? 'approved' : 'paused',
    check_note: JSON.stringify(check.note),
    ...(check.ok ? { consecutive_failures: 0, health_score: 100 } : {}),
    ...(check.ok && check.result.numbers?.newest_at ? { last_item_at: check.result.numbers.newest_at } : {}),
  };
  const { error: writeError } = await supabaseAdmin.from('seeder_sources').upsert(row, { onConflict: 'source_id,region' });
  if (writeError) throw writeError;
  if (check.ok) await retireCopies(region.region, sourceId);
  afterRegionChange([region.region]);
  logger.info('Around you state region', {
    region: region.region, geo_key: geoKey, made, feed: check.ok ? 'on' : 'paused',
    ...(check.ok ? {} : { reason: check.result.reason || check.result.status }),
  });
  return region;
}

/**
 * A source its own terms keep us from reading (stateOutlets.js `paused` / TERMS_FORBID): written as paused by its terms
 * (inactive, review_state 'paused', health.paused_by 'terms'), never read and never turned on by a rule. A row a person
 * turned on on /app/admin/sources (with the site's written permission) stays as they left it. Resolves to 'paused'
 * (written now) or 'kept'.
 */
async function pauseByTerms(region, existing, { sourceId, name, feed, rights, priority, reason }) {
  const note = parsedNote(existing?.check_note);
  const personOn = Boolean(existing?.active && existing.auto_approved === false && note?.reviewed_at);
  const alreadyPaused = existing && !existing.active && note?.health?.paused_by === 'terms';
  if (personOn || alreadyPaused) return 'kept';
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from('seeder_sources').upsert({
    source_id: sourceId,
    source_type: 'rss',
    url: existing?.url || feed,
    category: 'local_news',
    display_name: name,
    region: region.region,
    active: false,
    priority,
    access: 'free',
    auto_approved: false,
    rights_tier: rights,
    review_state: 'paused',
    check_note: JSON.stringify({
      ...(note || {}), v: 1, status: 'paused',
      health: { ...(note?.health || {}), paused_at: now, paused_by: 'terms', paused_reason: reason },
    }),
  }, { onConflict: 'source_id,region' });
  if (error) throw error;
  afterRegionChange([region.region]);
  logger.info('Around you source paused by its terms', { region: region.region, source: sourceId });
  return 'paused';
}

/**
 * One rule-made feed of a region: added after a live check (on when it reads, paused when not), checked again daily
 * while paused. A row a person turned off or decided on is left as it is; one whose site's own terms forbid reading it
 * is paused by its terms. Resolves to 'on', 'paused' or 'kept'.
 */
async function ensureCheckedFeed(region, { sourceId, name, feed, rights, kind, stateCode, force = false, paused = null }) {
  const { data: existing, error } = await supabaseAdmin.from('seeder_sources')
    .select('id, active, review_state, auto_approved, check_note, url')
    .eq('region', region.region).eq('source_id', sourceId).maybeSingle();
  if (error) throw error;
  const terms = paused || termsForbid(feed);
  if (terms) return pauseByTerms(region, existing, { sourceId, name, feed, rights, priority: 3, reason: terms });
  const note = parsedNote(existing?.check_note);
  const checkedRecently = note?.checked_at && Date.now() - Date.parse(note.checked_at) < STATE_RECHECK_MS;
  const ruleOwned = !existing || (existing.auto_approved && !existing.active && existing.review_state === 'paused');
  if (existing?.active || !ruleOwned || (existing && checkedRecently && !force)) return 'kept';
  const check = await checkTierFeed({ name, feed, kind, stateCode });
  const { error: writeError } = await supabaseAdmin.from('seeder_sources').upsert({
    source_id: sourceId,
    source_type: 'rss',
    url: check.ok ? check.result.url : feed,
    category: 'local_news',
    display_name: name,
    region: region.region,
    active: check.ok,
    priority: 3,
    access: 'free',
    auto_approved: true,
    rights_tier: rights,
    review_state: check.ok ? 'approved' : 'paused',
    check_note: JSON.stringify(check.note),
    ...(check.ok && check.result.numbers?.newest_at ? { last_item_at: check.result.numbers.newest_at } : {}),
  }, { onConflict: 'source_id,region' });
  if (writeError) throw writeError;
  if (check.ok) afterRegionChange([region.region]);
  return check.ok ? 'on' : 'paused';
}

/**
 * The same capitol outlet read inside a county or metro region (the pilot's clark_county and portland_metro read
 * rss:state_wa and rss:state_or before the tiers): once the state's own region reads it for everyone in the state, the
 * copy is turned off, with a note saying which region reads it now. Resolves to how many were turned off.
 */
async function retireCopies(stateRegionId, sourceId) {
  const { data, error } = await supabaseAdmin.from('seeder_sources').select('id, region, check_note')
    .eq('source_id', sourceId).eq('active', true).neq('region', stateRegionId);
  if (error) throw error;
  for (const row of data || []) {
    const note = parsedNote(row.check_note) || {};
    const { error: updateError } = await supabaseAdmin.from('seeder_sources').update({
      active: false,
      check_note: JSON.stringify({ ...note, read_by: stateRegionId, retired_at: new Date().toISOString() }),
    }).eq('id', row.id).eq('active', true);
    if (updateError) throw updateError;
    logger.info('Around you state outlet now read by its state region', { region: row.region, source: sourceId, read_by: stateRegionId });
  }
  if (data?.length) afterRegionChange(data.map((row) => row.region));
  return (data || []).length;
}

let statesRunning = null;
/**
 * Every state (and DC) has its region and its outlet, each feed checked live before it is turned on. Resolves to
 * { states, on, paused, made }. One run at a time per process.
 */
async function ensureStateRegions({ force = false } = {}) {
  if (statesRunning) return statesRunning;
  statesRunning = (async () => {
    const summary = { states: 0, on: 0, paused: 0, made: 0, failed: 0 };
    const before = new Set();
    {
      const { data, error } = await supabaseAdmin.from('seeder_config').select('geo_key').eq('geo_tier', 'state');
      if (error) throw error;
      (data || []).forEach((row) => before.add(row.geo_key));
    }
    for (const code of stateRegionCodes()) {
      try {
        const region = await ensureStateRegion(code, { force });
        if (!region) continue;
        summary.states += 1;
        if (!before.has(`state:${code}`)) summary.made += 1;
      } catch (err) {
        summary.failed += 1;
        logger.warn('Around you state region failed', { state: code, error: err.message });
      }
    }
    const { data: feeds, error } = await supabaseAdmin.from('seeder_sources')
      .select('active, source_id, seeder_config!inner(geo_tier)')
      .eq('seeder_config.geo_tier', 'state').like('source_id', 'rss:state_%');
    if (!error) {
      summary.on = (feeds || []).filter((row) => row.active).length;
      summary.paused = (feeds || []).filter((row) => !row.active).length;
    }
    logger.info('Around you state regions checked', summary);
    return summary;
  })().finally(() => { statesRunning = null; });
  return statesRunning;
}

// ── Metro regions ───────────────────────────────────────────────────────────

/**
 * Makes sure a Census metro or micro area has its region. Its outlets come from the bundled directories and the GDELT
 * backstop, not from here. Resolves to the region row or null.
 */
async function ensureMetroRegion(code) {
  const info = geoResolver.metroInfo(code);
  if (!info) return null;
  const geoKey = `metro:${info.code}`;
  const existing = await regionByKey(geoKey);
  if (existing) return existing;
  const curator = await curatorUserId();
  if (!curator) {
    logger.error('No curator user found — cannot make a metro region');
    return null;
  }
  const regionId = await freeRegionId(`metro_${info.code}`, slugify(info.short));
  const { row, made } = await insertRegion({
    region: regionId,
    curator_user_id: curator,
    active: true,
    active_sources: [],
    lat: info.lat,
    lng: info.lng,
    radius_meters: Math.max(info.radius_km, 1) * 1000,
    timezone: areaTimezone(info.lat, info.lng, info.states[0]),
    // "Austin area": UI copy says area or metro, never a media market's name.
    display_name: info.label,
    provisioned_by: 'tiers',
    geo_tier: 'metro',
    geo_key: geoKey,
    metro_code: info.code,
    state: info.states[0] || null,
    sources_checked_at: new Date().toISOString(),
  });
  if (made) {
    await ensureRuleSources(row.region, [gdeltSource(row.region)]);
    logger.info('Around you metro region made', { region: row.region, geo_key: geoKey });
    afterRegionChange();
  }
  return row;
}

/**
 * The sources a rule gives every state and metro region (recalls, GDELT), for regions made before those sources
 * existed. Runs with the daily state check. Resolves to how many regions were looked at.
 */
const TIER_PAGE = 1000;

// Every row of a query, read past PostgREST's 1,000-row page (a region for each of the 935 metro and micro areas and
// each state is near that already).
async function allRows(query) {
  const rows = [];
  for (let from = 0; ; from += TIER_PAGE) {
    const { data, error } = await query().range(from, from + TIER_PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < TIER_PAGE) return rows;
  }
}

async function ensureTierSources() {
  const regions = await allRows(() => supabaseAdmin.from('seeder_config').select('region, geo_tier, provisioned_by')
    .eq('active', true).in('geo_tier', ['state', 'metro']).order('region', { ascending: true }));
  // The rule sources there already, read once, so a daily check of a thousand regions writes only what is missing.
  const have = new Set((await allRows(() => supabaseAdmin.from('seeder_sources').select('id, source_id, region')
    .in('source_type', ['federal_recalls', 'gdelt']).order('id', { ascending: true })))
    .map((row) => `${row.region}|${row.source_id}`));
  for (const region of regions) {
    let wanted = [];
    if (region.geo_tier === 'state') {
      wanted = RECALL_SOURCES.map((source) => ({
        ...source, source_type: 'federal_recalls', category: 'safety', priority: 1, rights_tier: 'civic_full',
      }));
    } else if (region.provisioned_by === 'tiers') {
      wanted = [gdeltSource(region.region)];
    }
    const missing = wanted.filter((source) => !have.has(`${region.region}|${source.source_id}`));
    if (missing.length) await ensureRuleSources(region.region, missing);
  }
  // Every county region reads the public-safety feeds; one from before the tiers gains those it lacks.
  const counties = await allRows(() => supabaseAdmin.from('seeder_config').select('region, county_fips')
    .eq('active', true).eq('geo_tier', 'county').order('region', { ascending: true }));
  const safety = new Map();
  for (const row of await allRows(() => supabaseAdmin.from('seeder_sources').select('id, region, source_type')
    .in('source_type', COUNTY_SAFETY_TYPES).order('id', { ascending: true }))) {
    if (!safety.has(row.region)) safety.set(row.region, new Set());
    safety.get(row.region).add(row.source_type);
  }
  for (const region of counties) {
    const kinds = safety.get(region.region) || new Set();
    if (COUNTY_SAFETY_TYPES.every((type) => kinds.has(type))) continue;
    const county = region.county_fips ? geoResolver.countyInfo(region.county_fips) : null;
    if (!county) continue;
    await addMissingSafetySources(region.region, county, kinds)
      .catch((err) => logger.warn('Around you county safety feeds not added', { region: region.region, error: err.message }));
  }
  await ensurePilotTowns().catch((err) => logger.warn('Around you pilot towns not checked', { error: err.message }));
  return regions.length;
}

// ── Place regions ───────────────────────────────────────────────────────────

/**
 * A town's region (`place:<GEOID>`), made if missing. Resolves to the region row, or null for an unknown town.
 */
async function ensurePlaceRegion(geoid) {
  const place = geoResolver.placeInfo(geoid);
  if (!place || !place.county_fips) return null;
  const geoKey = `place:${place.geoid}`;
  const existing = await regionByKey(geoKey);
  if (existing) return existing;
  const curator = await curatorUserId();
  if (!curator) {
    logger.error('No curator user found — cannot make a place region');
    return null;
  }
  const regionId = await freeRegionId(slugify(`${place.name} ${place.state}`), place.geoid);
  const { row, made } = await insertRegion({
    region: regionId,
    curator_user_id: curator,
    active: true,
    active_sources: [],
    lat: place.lat,
    lng: place.lng,
    radius_meters: Math.round(Math.max(place.reach_km, 1) * 1000),
    timezone: timezoneFromLng(place.lat, place.lng),
    display_name: place.label,
    provisioned_by: 'tiers',
    geo_tier: 'place',
    geo_key: geoKey,
    metro_code: place.metro_code,
    state: place.state,
    county_fips: place.county_fips,
    county_name: place.county_name,
    // The county's finder run looks for the town's sources too.
    sources_checked_at: new Date().toISOString(),
  });
  if (made) {
    logger.info('Around you place region made', { region: row.region, geo_key: geoKey });
    afterRegionChange();
  }
  return row;
}

/**
 * Moves sources into a town's region from its county's: rows whose address is on one of `hosts` (the town's own
 * sites). A row already in the town's region under the same id stays where it was. Resolves to the ids moved.
 */
async function moveSourcesToPlace(placeRegion, countyRegionId, hosts) {
  const sites = new Set(hosts.map((host) => String(host).toLowerCase().replace(/^www\./, '')));
  const { data, error } = await supabaseAdmin.from('seeder_sources').select('id, source_id, url')
    .eq('region', countyRegionId);
  if (error) throw error;
  const moved = [];
  for (const row of data || []) {
    let host = '';
    try { host = new URL(row.url).hostname.toLowerCase().replace(/^www\./, ''); } catch { continue; }
    if (!sites.has(host)) continue;
    const { error: moveError } = await supabaseAdmin.from('seeder_sources').update({ region: placeRegion.region }).eq('id', row.id);
    if (moveError) {
      if (moveError.code !== '23505') throw moveError;
      continue;
    }
    moved.push(row.source_id);
  }
  if (moved.length) {
    logger.info('Around you sources moved to their town', { region: placeRegion.region, from: countyRegionId, sources: moved.length });
    afterRegionChange([placeRegion.region, countyRegionId]);
  }
  return moved;
}

// The pilot's towns (Clark County, WA) and the sources of theirs that were read in the county region before the place
// tier: each town's own sites, its library's and its downtown association's calendars, its school district's news.
const PILOT_TOWNS = Object.freeze([
  { geoid: '5309480', county: 'clark_county', hosts: ['cityofcamas.us', 'camaspl.librarycalendar.com', 'downtowncamas.com', 'camas.wednet.edu'] },
  { geoid: '5374060', county: 'clark_county', hosts: ['cityofvancouver.us', 'vansd.org'] },
  { geoid: '5304475', county: 'clark_county', hosts: ['cityofbg.org', 'battlegroundps.org'] },
  { geoid: '5358410', county: 'clark_county', hosts: ['ridgefieldwa.us', 'ridgefieldsd.org'] },
  { geoid: '5376405', county: 'clark_county', hosts: ['cityofwashougal.us', 'washougal.k12.wa.us'] },
]);

/** The pilot towns' regions, with their sources moved in from Clark County's. Runs with the daily tier check. */
async function ensurePilotTowns() {
  const { data: county } = await supabaseAdmin.from('seeder_config').select('region').eq('region', 'clark_county').maybeSingle();
  if (!county) return 0;
  let moved = 0;
  for (const town of PILOT_TOWNS) {
    const region = await ensurePlaceRegion(town.geoid);
    if (region) moved += (await moveSourcesToPlace(region, town.county, town.hosts)).length;
  }
  return moved;
}

// ── County regions ──────────────────────────────────────────────────────────

// Regions from before the tiers with no key whose centre lies in this county.
async function keylessRegionsIn(fips) {
  const { data, error } = await supabaseAdmin.from('seeder_config').select(REGION_COLUMNS)
    .is('geo_key', null).eq('active', true).neq('geo_tier', 'place')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []).filter((row) => {
    if (row.county_fips) return row.county_fips === fips;
    const geo = geoResolver.resolveGeo({ latitude: Number(row.lat), longitude: Number(row.lng) });
    return geo?.county.fips === fips;
  });
}

async function makeCountyRegion(county) {
  const geoKey = `county:${county.fips}`;
  const existing = await regionByKey(geoKey);
  if (existing) return { row: existing, made: false, adopted: false };

  // A region from before the tiers in this county becomes the county's region (the oldest, which has the most sources);
  // any other keeps being read by its circle.
  const [legacy] = await keylessRegionsIn(county.fips);
  if (legacy) {
    const { data, error } = await supabaseAdmin.from('seeder_config').update({
      updated_at: new Date().toISOString(),
      geo_tier: 'county',
      geo_key: geoKey,
      metro_code: county.metro_code,
      state: legacy.state || county.state,
      county_fips: county.fips,
      county_name: legacy.county_name || county.name,
    }).eq('region', legacy.region).is('geo_key', null).select(REGION_COLUMNS).maybeSingle();
    if (!error && data) {
      // It reads what every county region reads for safety (weather alerts, earthquakes), whatever it had before.
      await addMissingSafetySources(data.region, county)
        .catch((err) => logger.warn('Around you county safety feeds not added', { region: data.region, error: err.message }));
      return { row: data, made: false, adopted: true };
    }
    if (error && error.code !== '23505') throw error;
    const keyed = await regionByKey(geoKey);
    if (keyed) return { row: keyed, made: false, adopted: false };
  }

  const curator = await curatorUserId();
  if (!curator) {
    logger.error('No curator user found — cannot provision a county region');
    return { row: null, made: false, adopted: false };
  }
  const regionId = await freeRegionId(slugify(`${county.name} ${county.state}`), county.fips);
  const sources = countySources(regionId, county);
  const { row, made } = await insertRegion({
    region: regionId,
    curator_user_id: curator,
    active: true,
    active_sources: sources.map((src) => src.source_id),
    lat: county.lat,
    lng: county.lng,
    // Wide enough to hold the whole county, so wildfires and road work anywhere in it are near.
    radius_meters: Math.max(county.reach_km || 25, 5) * 1000,
    timezone: timezoneFromLng(county.lat, county.lng),
    display_name: county.label,
    provisioned_by: 'instant',
    geo_tier: 'county',
    geo_key: geoKey,
    metro_code: county.metro_code,
    state: county.state,
    county_fips: county.fips,
    county_name: county.name,
  });
  if (made) await addSources(row.region, sources);
  return { row, made, adopted: false };
}

/**
 * The county's region, made or keyed if it has none, with its metro's and state's regions. Keyed only by the public
 * county code. Resolves to the county region row (or null for an unknown code).
 */
async function ensureCountyRegion(fips) {
  const county = geoResolver.countyInfo(fips);
  if (!county) return null;
  const { row, made, adopted } = await makeCountyRegion(county);
  if (!row) return null;
  if (made || adopted) {
    logger.info(made ? 'Around you county region made' : 'Around you county region keyed', {
      region: row.region, geo_key: `county:${county.fips}`,
    });
    afterRegionChange();
  }
  // Its metro and its state, so the first read has more than the county's own few sources.
  if (county.metro_code) {
    await ensureMetroRegion(county.metro_code)
      .catch((err) => logger.warn('Around you metro region failed', { metro: county.metro_code, error: err.message }));
  }
  if (!(await regionByKey(`state:${county.state}`))) {
    await ensureStateRegion(county.state)
      .catch((err) => logger.warn('Around you state region failed', { state: county.state, error: err.message }));
  }
  return row;
}

/**
 * Around you coverage for a county, by its public 5-digit code only (POST /api/saved-places/area/around). At most once
 * every ten minutes per county per process; one run at a time per county.
 */
async function ensureCountyCoverage(fips) {
  const code = String(fips || '');
  if (!/^\d{5}$/.test(code)) return null;
  if (_countyRuns.has(code)) return _countyRuns.get(code);
  const last = _recentCounties.get(code);
  if (last && Date.now() - last < COUNTY_CHECK_COOLDOWN_MS) return null;
  _recentCounties.set(code, Date.now());
  forgetCooldowns(_recentCounties, COUNTY_CHECK_COOLDOWN_MS);
  const run = ensureCountyRegion(code)
    .catch((err) => {
      // Tried again on the next request.
      _recentCounties.delete(code);
      logger.error('Around you county coverage failed', { county: code, error: err.message });
      return null;
    })
    .finally(() => _countyRuns.delete(code));
  _countyRuns.set(code, run);
  return run;
}

/**
 * Around you coverage for a point a person set (a viewing location, a Home, a saved place). The point finds its
 * county in memory and goes no further; the person's id only spaces out repeat checks in memory. Runs in the
 * background (fire-and-forget) from the routes, so it never slows them.
 */
async function ensureRegionCoverage({ latitude, longitude, userId } = {}) {
  // Skip if no valid coordinates
  if (!hasUsableCoordinates(latitude, longitude)) return;

  // Cooldown check
  if (userId) {
    const lastCheck = _recentChecks.get(userId);
    if (lastCheck && Date.now() - lastCheck < PROVISION_CHECK_COOLDOWN_MS) return;
    _recentChecks.set(userId, Date.now());
    forgetCooldowns(_recentChecks, PROVISION_CHECK_COOLDOWN_MS);
  }

  try {
    const geo = geoResolver.resolveGeo({ latitude, longitude });
    if (!geo) return; // not in a US county
    await ensureCountyCoverage(geo.county.fips);
  } catch (err) {
    // Non-critical: log and move on. User's location update should not fail.
    logger.error('Around you region provisioning failed', { error: err.message });
  }
}

/**
 * Provision the region for the county holding the given coordinates (kept for callers from before the tiers).
 */
async function provisionInstantRegion({ latitude, longitude } = {}) {
  if (!hasUsableCoordinates(latitude, longitude)) {
    logger.warn('Skipping region provisioning for unusable coordinates');
    return null;
  }
  const geo = geoResolver.resolveGeo({ latitude, longitude });
  if (!geo) {
    logger.info('No US county at this point; no region provisioned');
    return null;
  }
  return ensureCountyRegion(geo.county.fips);
}

module.exports = {
  ensureRegionCoverage,
  ensureCountyCoverage,
  ensureCountyRegion,
  ensureMetroRegion,
  ensurePlaceRegion,
  moveSourcesToPlace,
  ensurePilotTowns,
  ensureStateRegion,
  ensureStateRegions,
  ensureTierSources,
  stateRegionCodes,
  provisionInstantRegion,
  // Exported for testing
  haversineM,
  hasUsableCoordinates,
  timezoneFromLng,
  slugify,
  DEFAULT_RADIUS_M,
};
