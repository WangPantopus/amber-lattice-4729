/**
 * Around you, the everywhere layer (AROUNDFEEDS, November 24, 2026): every hour the worker reads public feeds that work
 * for any US address and writes what is near each active region into seeder_content_queue, the list the Around you
 * page already reads (services/aroundYouService.js): wildfires (National Interagency Fire Center), federal disaster
 * declarations for the region's county (FEMA), state road projects (the federal work zone registry) and the region's
 * calendar files (seeder_sources rows of type 'ical').
 *
 * The same run keeps Around you's topics and history (November 24, 2026): it reads each news outlet's own labels for
 * the stories the fetcher has (services/aroundYou/feeds/outletTags.js), then makes sure every story is a post with its
 * region and topics, opened or not (archivePass in services/aroundYouService.js), so people can scroll back.
 *
 * Each country-wide or state-wide feed is read once a run for all regions. A feed that fails is skipped for this run
 * and logged by host, never with a point. A run never throws and never overlaps the next. Nothing runs while Around
 * you is off (AROUND_YOU). Earthquakes and weather alerts stay with the seeder Lambda.
 *
 * Four tiers (Around you Magazine build, December 2, 2026): once a day the run makes sure every state (and DC) has its
 * region reading its capitol outlet (services/seederProvisioningService.js ensureStateRegions). Wildfires, disaster
 * declarations and road work are about what is near, so they are read for place and county regions (and the regions
 * from before the tiers), never for a whole state or a metro made by the tiers.
 *
 * Civic and federal sources (December 2026): each run reads the public meeting systems of the governments the civic
 * discovery found (feeds/legistar.js), rivers near flood stage (feeds/rivers.js) and the forecast office's discussion
 * of the weather (feeds/forecastDiscussion.js) for each county region, federal recalls once for the whole country into
 * each state's region (feeds/recalls.js), the GDELT backstop for a few metros people read (feeds/gdelt.js) and, with
 * WSDOT_ACCESS_CODE, Washington's live highway alerts; then it looks for two more counties' civic sources on their
 * governments' own sites (feeds/civicPlus.js).
 *
 * Pacing (December 2026): every read of a site goes through pacedFetch (guardedFetch.js), at least a second apart per
 * host across the whole run, robots.txt first where the adapter asks; calendars are read six sites at a time.
 *
 * Source health (services/aroundYou/sourceHealth.js): every calendar read is recorded on its source, a slice of the
 * active feeds is read each run (each about every six hours), and a source that fails 5 reads in a row, has had no
 * new item for 30 days or now refuses automated readers is paused for a person on /app/admin/sources (and turned
 * back on when it reads again). Sources on a government's own site are marked public record. Before anything is read,
 * a source on a site whose own terms forbid what Pantopus does is paused by its terms (sourceHealth.termsPass).
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { aroundYouEnabled } = require('../utils/featureFlags');
const { fillRegionFacts } = require('../services/aroundYou/regionFacts');
const { writeRows } = require('../services/aroundYou/feeds/rows');
const wildfire = require('../services/aroundYou/feeds/wildfire');
const fema = require('../services/aroundYou/feeds/fema');
const roadwork = require('../services/aroundYou/feeds/roadwork');
const ical = require('../services/aroundYou/feeds/ical');
const { writeChecked } = require('../services/aroundYou/checked');
const { runDueRegions } = require('../services/aroundYou/sourceFinder');
const outletTags = require('../services/aroundYou/feeds/outletTags');
const { archivePass } = require('../services/aroundYouService');
const { ensureStateRegions, ensureTierSources } = require('../services/seederProvisioningService');
const legistar = require('../services/aroundYou/feeds/legistar');
const recalls = require('../services/aroundYou/feeds/recalls');
const gdelt = require('../services/aroundYou/feeds/gdelt');
const rivers = require('../services/aroundYou/feeds/rivers');
const forecastDiscussion = require('../services/aroundYou/feeds/forecastDiscussion');
const civicPlus = require('../services/aroundYou/feeds/civicPlus');
const { robotsReader } = require('../services/aroundYou/sourceFinder');
const sourceHealth = require('../services/aroundYou/sourceHealth');

let running = false;
// State regions are checked once a day per process (the first run after a start, then daily).
const STATES_EVERY_MS = 24 * 3_600_000;
let statesCheckedAt = 0;
// The rights of every source are checked once per process (a new release, a restart); new ones as they are read.
let rightsChecked = false;
const PAGE = 1000;
// The history pass looks back a month the first time this process runs it (a new release, a restart), then only
// over what the fetcher added since.
const FIRST_HISTORY_HOURS = 30 * 24;
const HISTORY_HOURS = 3;
let historyKept = false;

function hostOf(link) {
  try { return new URL(link).host; } catch { return 'unknown'; }
}

async function activeRegions() {
  const rows = [];
  // Every state, metro and county may have a region (four tiers): read past PostgREST's 1,000-row page.
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from('seeder_config')
      .select('region, lat, lng, display_name, timezone, state, county_fips, county_name, geo_tier, geo_key, provisioned_by, '
        + 'metro_code, last_opened_at')
      .eq('active', true)
      .order('region', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows.filter((region) => Number.isFinite(Number(region.lat)) && Number.isFinite(Number(region.lng)));
}

// Whether a region reads what is near (wildfires, declarations, road work): a county's region (and the regions from
// before the tiers). Not a state or a metro the tiers made (their centres are a whole area's), and not a town (its
// county reads them for it). The Portland metro region from the pilot keeps reading them.
function readsNearby(region) {
  if (region.geo_tier === 'state' || region.geo_tier === 'place') return false;
  return !(region.geo_tier === 'metro' && region.provisioned_by === 'tiers');
}

const SOURCE_COLUMNS = 'id, source_id, source_type, url, display_name, region, active, review_state, auto_approved, '
  + 'rights_tier, consecutive_failures, health_score, last_item_at, user_flag_count, check_note, created_at';

// Sources of some types in some regions, paged by type (a list of thousands of regions does not fit in an address).
async function sourcesIn(types, regionIds, { paused = false } = {}) {
  if (!regionIds.length) return [];
  const wanted = new Set(regionIds);
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let query = supabaseAdmin.from('seeder_sources').select(SOURCE_COLUMNS).in('source_type', types);
    // A source the health monitor paused is still read, so it is turned back on once it reads again.
    query = paused ? query.or('active.eq.true,review_state.eq.paused') : query.eq('active', true);
    const { data, error } = await query.order('id', { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []).filter((row) => wanted.has(row.region)));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

async function calendarSources(regionIds) {
  return sourcesIn(['ical'], regionIds, { paused: true });
}

// Active sources of some types in some regions (every column the health monitor records).
async function sourcesOf(types, regionIds) {
  return sourcesIn(types, regionIds);
}

// Up to this many sites are read side by side; one site's reads go one after another, a second apart (pacedFetch).
const SITE_LANES = 6;

// Runs `work` on every item, grouped by the host it reads: a site's items one after another, up to SITE_LANES sites at
// once, the sites with the most to read first. Thousands of calendars stay well inside the hour without bursting any
// one site.
async function bySite(items, work) {
  const groups = new Map();
  for (const item of items) {
    const key = hostOf(item.url);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const queue = [...groups.values()].sort((a, b) => b.length - a.length);
  const lane = async () => {
    for (let group = queue.shift(); group; group = queue.shift()) {
      for (const item of group) await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(SITE_LANES, queue.length) }, lane));
}

async function run() {
  const stats = { regions: 0, added: 0, refreshed: 0, failed_feeds: 0 };
  const failed = (feed, err) => {
    stats.failed_feeds += 1;
    logger.warn('Around you feeds: a feed was skipped this run', { feed, error: err.message });
  };
  // A source on a site whose own terms forbid what we do is paused before this run (or the Lambda) reads it.
  stats.terms_paused = await sourceHealth.termsPass().catch((err) => {
    logger.warn('Around you feeds: source terms not checked', { error: err.message });
    return null;
  });
  const all = await activeRegions();
  const local = await fillRegionFacts(all.filter(readsNearby));
  const regions = [...local, ...all.filter((region) => !readsNearby(region))];
  stats.regions = regions.length;
  if (!regions.length) {
    stats.state_regions = await checkStateRegions();
    return stats;
  }

  const rowsByRegion = new Map(regions.map((region) => [region.region, []]));
  const add = (region, rows) => rowsByRegion.get(region.region).push(...rows);

  // Country-wide feeds, read once.
  const [fires, declarations, registry, wsdot] = await Promise.all([
    wildfire.readWildfires().catch((err) => { failed('wildfire', err); return null; }),
    fema.readDeclarations().catch((err) => { failed('fema', err); return null; }),
    roadwork.readRegistry().catch((err) => { failed('roadwork registry', err); return null; }),
    roadwork.readWsdotAlerts().catch((err) => { failed('wsdot alerts', err); return null; }),
  ]);
  if (wsdot) {
    for (const region of local) add(region, roadwork.wsdotRows(region, wsdot));
  }
  for (const region of local) {
    if (fires) add(region, wildfire.wildfireRows(region, fires.fires, fires.pages));
    if (declarations) add(region, fema.declarationRows(region, declarations));
  }

  // State road feeds: each feed once, for every place and county region in its states.
  const roadStatesRead = new Set();
  if (registry) {
    const states = new Set(local.map((region) => String(region.state || '').toUpperCase()).filter(Boolean));
    for (const entry of registry.filter((feed) => feed.states.some((state) => states.has(state)))) {
      let features;
      try {
        features = await roadwork.readFeedEvents(entry);
      } catch (err) {
        failed(`roadwork ${hostOf(entry.url)}`, err);
        continue;
      }
      entry.states.forEach((state) => roadStatesRead.add(state));
      for (const region of local.filter((r) => entry.states.includes(String(r.state || '').toUpperCase()))) {
        add(region, roadwork.roadworkRows(region, entry, features));
      }
    }
  }

  // Calendar files, each read once, six sites at a time, after the site's robots.txt (read once a run) lets us in; a site
  // that now refuses automated readers pauses its calendars (sourceHealth.recordRead).
  const robotsFor = robotsReader();
  const sources = await calendarSources(regions.map((region) => region.region))
    .catch((err) => { failed('calendar list', err); return []; });
  const regionById = new Map(regions.map((region) => [region.region, region]));
  await bySite(sources, async (source) => {
    const region = regionById.get(source.region);
    if (!region) return;
    let pausedByMonitor = false;
    try { pausedByMonitor = JSON.parse(source.check_note || '{}')?.health?.paused_by === 'monitor'; } catch { /* no note */ }
    if (!source.active && !pausedByMonitor) return;
    let read;
    try {
      if (!(await robotsFor(new URL(source.url))).allowed) {
        await sourceHealth.recordRead(source, { ok: false, refused: true, error: 'robots.txt asks automated readers to stay out' })
          .catch((err) => logger.warn('Around you feeds: calendar health not recorded', { source: source.source_id, error: err.message }));
        return;
      }
      const rows = ical.calendarRows(region, source, await ical.readCalendar(source));
      if (source.active) add(region, rows);
      // A calendar's "last item" is the last time it had an event coming up.
      read = { ok: true, items: rows.length, newestAt: rows.length ? new Date().toISOString() : null };
    } catch (err) {
      failed(`calendar ${hostOf(source.url)}`, err);
      read = { ok: false, error: err.message };
    }
    await sourceHealth.recordRead(source, read)
      .catch((err) => logger.warn('Around you feeds: calendar health not recorded', { source: source.source_id, error: err.message }));
  });

  // Public meeting systems (Legistar), each read once.
  const meetingSources = await sourcesOf(['legistar'], local.map((region) => region.region))
    .catch((err) => { failed('legistar list', err); return []; });
  for (const source of meetingSources) {
    const region = regionById.get(source.region);
    if (!region) continue;
    let read;
    try {
      const rows = legistar.legistarRows(region, source, await legistar.readLegistar(source, { robotsFor }));
      add(region, rows);
      read = { ok: true, items: rows.length, newestAt: rows.length ? new Date().toISOString() : null };
    } catch (err) {
      failed(`legistar ${hostOf(source.url)}`, err);
      read = { ok: false, error: err.message };
    }
    await sourceHealth.recordRead(source, read)
      .catch((err) => logger.warn('Around you feeds: meeting source health not recorded', { source: source.source_id, error: err.message }));
  }

  // Rivers near flood stage (one read per state with county regions) and the forecasters' discussion of the weather
  // (one page per forecast office, every two hours), for the county regions.
  const river = await rivers.readGauges(local, { robotsFor }).catch((err) => { failed('river gauges', err); return null; });
  if (river) {
    for (const region of local) add(region, rivers.riverRows(region, river.gauges));
    stats.rivers = river.gauges.length;
  }
  const forecast = await forecastDiscussion.readDiscussions(local, { robotsFor })
    .catch((err) => { failed('forecast discussions', err); return null; });
  if (forecast) {
    if (forecast.failed.length) failed('forecast discussions', new Error(`not read for ${forecast.failed.join(', ')}`));
    for (const region of local) add(region, forecastDiscussion.discussionRows(region, forecast.discussions));
    stats.forecast_offices = forecast.discussions.size;
  }

  // Federal recalls, read once for the country, into each state region whose recall source is on.
  const states = regions.filter((region) => region.geo_tier === 'state');
  const recallSources = await sourcesOf(['federal_recalls'], states.map((region) => region.region))
    .catch((err) => { failed('recall list', err); return []; });
  if (recallSources.length) {
    const [fda, cpsc] = await Promise.all([
      recalls.readFda({ robotsFor }).catch((err) => { failed('recalls fda', err); return null; }),
      recalls.readCpsc({ robotsFor }).catch((err) => { failed('recalls cpsc', err); return null; }),
    ]);
    const on = new Set(recallSources.map((source) => `${source.region}|${source.source_id}`));
    for (const region of states) {
      add(region, recalls.recallRows(region, {
        fda: on.has(`${region.region}|recalls:fda`) ? fda : null,
        cpsc: on.has(`${region.region}|recalls:cpsc`) ? cpsc : null,
      }));
    }
  }

  // GDELT: a few metros a run, the ones people read first.
  const metros = regions.filter((region) => region.geo_tier === 'metro');
  const gdeltSources = await sourcesOf(['gdelt'], metros.map((region) => region.region))
    .catch((err) => { failed('gdelt list', err); return []; });
  const byMetro = new Map(metros.map((region) => [region.region, region]));
  const gdeltDue = gdeltSources
    .map((source) => ({ source, region: byMetro.get(source.region) }))
    .filter(({ region }) => region)
    .sort((a, b) => String(b.region.last_opened_at || '').localeCompare(String(a.region.last_opened_at || '')))
    .slice(0, gdelt.MAX_PER_RUN);
  for (const { source, region } of gdeltDue) {
    try {
      const articles = await gdelt.readMetro(region, { robotsFor });
      if (articles === null) {
        // GDELT asked us to wait (429): the process leaves it alone for an hour.
        logger.info('Around you feeds: GDELT asked us to wait', { metros_left: gdeltDue.length });
        stats.gdelt = 'waiting';
        break;
      }
      // Each row names its outlet ("From KTVH."), not its domain.
      add(region, await gdelt.nameRows(gdelt.gdeltRows(region, source, articles), { robotsFor }));
    } catch (err) {
      failed('gdelt', err);
    }
  }

  // What was really checked for each region, for the On watch card (services/aroundYou/checked.js).
  await writeChecked(Object.fromEntries(local.map((region) => [region.region, {
    wildfire: Boolean(fires),
    fema: Boolean(declarations) && /^\d{5}$/.test(String(region.county_fips || '')),
    roads: roadStatesRead.has(String(region.state || '').toUpperCase()),
    rivers: Boolean(river?.states.has(String(region.state || '').toUpperCase() || '?')),
  }]))).catch((err) => logger.warn('Around you feeds: checks not recorded', { error: err.message }));

  for (const region of regions) {
    try {
      const { added, refreshed } = await writeRows(region.region, rowsByRegion.get(region.region));
      stats.added += added;
      stats.refreshed += refreshed;
    } catch (err) {
      logger.warn('Around you feeds: rows not written for a region', { region: region.region, error: err.message });
    }
  }

  // The outlets' own labels for their stories, then the history: a post for every story, with its region and topics.
  stats.labels = await outletTags.run(regions).catch((err) => {
    logger.warn('Around you feeds: the outlets\' labels were not read', { error: err.message });
    return null;
  });
  stats.history = await archivePass({ sinceHours: historyKept ? HISTORY_HOURS : FIRST_HISTORY_HOURS })
    .then((kept) => {
      historyKept = true;
      return kept;
    })
    .catch((err) => {
      logger.warn('Around you feeds: the history was not kept', { error: err.message });
      return null;
    });

  // Sources for new counties (piece 4): regions whose own sources were never looked for go to the source finder, about
  // RUNS_PER_DAY / 24 a run (nothing while AROUND_YOU_SOURCE_FINDER is off).
  stats.source_finder = await runDueRegions().catch((err) => {
    logger.warn('Around you feeds: the source finder failed', { error: err.message });
    return null;
  });
  stats.state_regions = await checkStateRegions();
  // Two more counties' civic sources, found on their governments' own sites.
  stats.civic = await civicPlus.runDue({ limit: 2 }).catch((err) => {
    logger.warn('Around you feeds: civic sources not looked for', { error: err.message });
    return null;
  });
  // Source health: this hour's slice of the feeds, and (once per process) every source's rights.
  stats.health = await sourceHealth.probeSources().catch((err) => {
    logger.warn('Around you feeds: source health not checked', { error: err.message });
    return null;
  });
  if (!rightsChecked) {
    stats.civic_marked = await sourceHealth.rightsPass()
      .then((changed) => { rightsChecked = true; return changed; })
      .catch((err) => { logger.warn('Around you feeds: source rights not checked', { error: err.message }); return null; });
  }
  return stats;
}

// Every state's region and outlet, once a day (each new or paused feed is read live before it is turned on).
async function checkStateRegions() {
  if (Date.now() - statesCheckedAt < STATES_EVERY_MS) return null;
  statesCheckedAt = Date.now();
  try {
    const summary = await ensureStateRegions();
    summary.tier_sources = await ensureTierSources();
    return summary;
  } catch (err) {
    statesCheckedAt = 0;
    logger.warn('Around you feeds: state regions not checked', { error: err.message });
    return null;
  }
}

module.exports = async function aroundYouFeeds() {
  if (!aroundYouEnabled()) return { skipped: 'off' };
  if (running) return { skipped: 'running' };
  running = true;
  try {
    const stats = await run();
    logger.info('Around you feeds: run done', stats);
    return stats;
  } catch (err) {
    logger.warn('Around you feeds: run failed', { error: err.message });
    return { error: err.message };
  } finally {
    running = false;
  }
};
