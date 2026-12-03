/**
 * Source directories (Around you Magazine build, December 2, 2026; spec section 3.4, Tier A): a list of local
 * outlets that their publisher allows Pantopus to reuse — a member export the founder obtains with permission — seeded
 * into the regions they serve. An entry gives an outlet's name, its own home page, its city and state (and a scope:
 * 'local' or 'statewide'); never a feed address made up here. seedDirectory() places each outlet in its region (its
 * city's metro or micro area, else its city's county; a statewide outlet in its state), finds the feed the outlet's own
 * site names, reads it through the fetch guard after robots.txt allows it, and:
 *  - turns it on by rule (Tier A, `directory:<label>`) when it reads, has an item from the last 30 days, and at least
 *    15% of its items name the region's places (a station feed of national stories alone is not local);
 *  - proposes it for review (Tier C) when it reads but misses one of those;
 *  - notes it (not written) when it does not read.
 *
 * No directory is bundled: checked on 2026-12-02, INN's member directory, LION Publishers' member list, 6AM City and
 * Axios Local forbid automated collection or reuse in their terms, and CPB's station list survives only in Internet
 * Archive copies whose terms grant access for research. They wait on the founder (written permission or an export);
 * scripts/seed-around-you-directory.js seeds a permitted file.
 *
 * File shape: { "directory": "<name>", "outlets": [{ "name", "home_page", "city", "state", "scope", "kind"? }] }
 * (kind: 'radio' | 'tv' | 'news'; default news).
 */

const fs = require('fs');
const logger = require('../../../utils/logger');
const geoResolver = require('../geoResolver');

const DAY_MS = 24 * 3_600_000;
const ALIVE_DAYS = 30;
const MIN_LOCAL_SHARE = 0.15;

/**
 * The region an outlet belongs in, made if missing: a statewide outlet's state; a local one's city's metro or micro
 * area, else its city's county. Null when its city is not found.
 */
async function regionFor(outlet) {
  const provisioning = require('../../seederProvisioningService');
  const state = String(outlet.state || '').toUpperCase();
  if (outlet.scope === 'statewide') return provisioning.ensureStateRegion(state);
  const geoid = geoResolver.placeIdFor(outlet.city, state);
  const place = geoid ? geoResolver.placeInfo(geoid) : null;
  if (!place?.county_fips) return null;
  return place.metro_code
    ? provisioning.ensureMetroRegion(place.metro_code)
    : provisioning.ensureCountyRegion(place.county_fips);
}

function alive(result, now) {
  const newest = Date.parse(result.numbers?.newest_at || '');
  return Number.isFinite(newest) && now - newest <= ALIVE_DAYS * DAY_MS;
}

const KIND = { radio: 'radio', tv: 'television', television: 'television', joint: 'radio' };

/**
 * Seeds one directory file. `label` is how a reviewer reads the rule ("listed in <label>"); `limit` caps the outlets
 * read (a first run in steps); `dryRun` reads and decides but writes nothing. Resolves to { on, proposed, noted,
 * unplaced, results }.
 */
async function seedDirectory(file, { label, limit = Infinity, dryRun = false, now = new Date() } = {}) {
  const directory = JSON.parse(fs.readFileSync(file, 'utf8'));
  const name = label || directory.directory || 'a directory';
  const summary = { directory: name, on: 0, proposed: 0, noted: 0, unplaced: 0, results: [] };
  const sf = require('../sourceFinder');
  const { localWords } = require('../sourceTiers');
  const robotsFor = sf.robotsReader();
  const outlets = (directory.outlets || []).filter((outlet) => outlet.home_page).slice(0, limit);
  const changed = new Set();
  for (const outlet of outlets) {
    const region = await regionFor(outlet).catch(() => null);
    if (!region) {
      summary.unplaced += 1;
      summary.results.push({ name: outlet.name, outcome: 'unplaced' });
      continue;
    }
    const rows = await sf.regionSources(region.region);
    const words = localWords(region);
    const candidate = {
      kind: KIND[outlet.kind] || 'nonprofit_news', name: String(outlet.name || outlet.organization).slice(0, 80),
      home_page: outlet.home_page, feed_url: outlet.feed_url || '', why: `Listed in ${name}`,
    };
    const result = await sf.checkCandidate(candidate, { city: null, county: null, state: region.state, stateName: null, words },
      robotsFor, now);
    if (result.status !== 'proposed') {
      summary.noted += 1;
      summary.results.push({ name: candidate.name, region: region.region, outcome: 'noted', reason: result.reason || result.status });
      continue;
    }
    const n = result.numbers || {};
    const share = n.items && n.naming !== null && n.naming !== undefined ? n.naming / n.items : 0;
    const on = alive(result, now) && share >= MIN_LOCAL_SHARE;
    const decision = on
      ? { tier: 'A', active: true, review_state: 'approved', rights_tier: 'commercial_brief', gates: { rule: `directory:${name}` }, reason: null }
      : { tier: 'C', active: false, review_state: 'proposed', rights_tier: 'commercial_brief', gates: {},
        reason: !alive(result, now) ? `no item in ${ALIVE_DAYS} days` : `${Math.round(share * 100)}% of items name the place` };
    if (!dryRun) {
      await sf.writeResult(region.region, rows, { ...candidate, placeWords: words.slice(0, 4).join(', ') }, result, now, { decision });
      if (on) changed.add(region.region);
    }
    if (on) summary.on += 1; else summary.proposed += 1;
    summary.results.push({ name: candidate.name, region: region.region, outcome: on ? 'on' : 'proposed', url: result.url, reason: decision.reason });
  }
  if (changed.size) await geoResolver.touchRegions([...changed]);
  logger.info('Around you directory seeded', {
    directory: name, on: summary.on, proposed: summary.proposed, noted: summary.noted, unplaced: summary.unplaced, dry_run: dryRun,
  });
  return summary;
}

module.exports = { seedDirectory, regionFor };
