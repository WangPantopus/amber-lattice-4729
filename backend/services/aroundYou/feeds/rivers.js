/**
 * Rivers near flood stage (Around you Magazine build, December 2026; spec section 3.5, "USGS river/flood gauges"): the
 * river gauges of NOAA's National Water Prediction Service (api.water.noaa.gov; most read by the U.S. Geological
 * Survey), public record. Each run reads, for every state with a county region, the gauges in one box around that
 * state's county regions (one request a state, about 2 seconds and well under a megabyte, a second apart), then the
 * details of the gauges it keeps: their flood stages and what flooding there does (kept six hours).
 *
 * Kept for a region: gauges in its county or within EDGE_KM of the county line (rivers are county lines), or within
 * WITHIN_KM of a region from before the tiers, whose reading from the last OBSERVED_HOURS is at action stage or
 * flooding, or whose forecast floods. Gauges out of service or not reporting are left out. A gauge's row keeps its
 * post while it stays high (its feed id is the gauge's) and leaves the page some hours after the river drops.
 *
 * Link: the gauge's page on water.noaa.gov, the service's own public page (hydrograph, forecast, flood stages).
 *
 * Priority: 1 for a gauge flooding now inside the region's own county outline; 2 for one just across the county line
 * (within EDGE_KM: still the county's river), near flood stage or only forecast to flood. The magazine's alert strip
 * takes priority 1 first within a severity (December 3, 2026). A gauge on a river that is itself the county line can
 * fall inside either county's outline: both St. Johns gauges by Lake County, FL (Astor, DeLand) are Lake County's.
 */

const { pacedFetch, checkedUrl } = require('../guardedFetch');
const { countyBox } = require('../geoResolver');
const { km, kmFromRegion, countyKeyed, centre } = require('./place');

const SOURCE = 'rivers:nwps';
const API = 'https://api.water.noaa.gov/nwps/v1/gauges';
const PAGE = 'https://water.noaa.gov/gauges/';
// Rivers are county lines: a gauge this close to a county region's outline is its river too.
const EDGE_KM = 3;
// A region from before the tiers (centred on its first person's point) reads gauges this close to its centre.
const WITHIN_KM = 30;
const OBSERVED_HOURS = 6;
const HOUR_MS = 3_600_000;
const DETAILS_PER_RUN = 25;
const DETAIL_KEEP_MS = 6 * HOUR_MS;
const LEVEL = { action: 1, minor: 2, moderate: 3, major: 4 };
const WORDS = { action: 'near flood stage', minor: 'minor flooding', moderate: 'moderate flooding', major: 'major flooding' };

const details = new Map(); // lid -> { at, flood }

async function readJson(url, robotsFor) {
  const checked = checkedUrl(url);
  if (robotsFor && !(await robotsFor(checked)).allowed) throw new Error(`robots.txt disallows ${checked.host}`);
  const answer = await pacedFetch(checked.href, { accept: 'application/json' });
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status} from ${checked.host}`);
  return JSON.parse(answer.body.toString('utf8'));
}

// The box a region's gauges come from, in degrees.
function boxOf(region) {
  const box = countyKeyed(region) ? countyBox(region.county_fips) : null;
  const c = centre(region);
  const reach = box ? EDGE_KM : WITHIN_KM;
  const base = box || { minLat: c.lat, maxLat: c.lat, minLng: c.lng, maxLng: c.lng };
  const dLat = reach / 111.32;
  const dLng = reach / (111.32 * Math.max(Math.cos(((base.minLat + base.maxLat) / 2) * (Math.PI / 180)), 0.2));
  return { minLat: base.minLat - dLat, maxLat: base.maxLat + dLat, minLng: base.minLng - dLng, maxLng: base.maxLng + dLng };
}

function union(a, b) {
  if (!a) return b;
  return {
    minLat: Math.min(a.minLat, b.minLat), maxLat: Math.max(a.maxLat, b.maxLat),
    minLng: Math.min(a.minLng, b.minLng), maxLng: Math.max(a.maxLng, b.maxLng),
  };
}

// A gauge's category now (from a reading in the last OBSERVED_HOURS) and in its forecast.
function levels(gauge, now) {
  const observed = gauge.status?.observed || {};
  const forecast = gauge.status?.forecast || {};
  const fresh = Date.parse(observed.validTime || '') >= now - OBSERVED_HOURS * HOUR_MS;
  const nowLevel = fresh ? LEVEL[observed.floodCategory] || 0 : 0;
  const ahead = Date.parse(forecast.validTime || '') >= now - HOUR_MS ? LEVEL[forecast.floodCategory] || 0 : 0;
  // A forecast at action stage only is not news until the river gets there.
  return { now: nowLevel, ahead: ahead >= LEVEL.minor ? ahead : 0, observed, forecast };
}

/**
 * The gauges near the given regions that are high or forecast to flood, and the states whose gauges were read:
 * { gauges: [{ lid, name, lat, lng, state, level, flood, usgs }], states: Set<state code> }. One read per state (regions
 * grouped by their state), then the details of the kept gauges. Throws only when no state could be read.
 */
async function readGauges(regions, { robotsFor = null, now = Date.now() } = {}) {
  const boxes = new Map();
  for (const region of regions) {
    const state = String(region.state || '').toUpperCase() || '?';
    boxes.set(state, union(boxes.get(state), boxOf(region)));
  }
  const kept = new Map();
  const statesRead = new Set();
  let lastError = null;
  for (const [state, box] of boxes) {
    const params = new URLSearchParams({
      'bbox.xmin': box.minLng.toFixed(3), 'bbox.ymin': box.minLat.toFixed(3),
      'bbox.xmax': box.maxLng.toFixed(3), 'bbox.ymax': box.maxLat.toFixed(3), srid: 'EPSG_4326',
    });
    // One state's read failing leaves the other states' rivers in this run.
    let data;
    try {
      data = await readJson(`${API}?${params}`, robotsFor);
      statesRead.add(state);
    } catch (err) {
      lastError = err;
      continue;
    }
    for (const gauge of Array.isArray(data?.gauges) ? data.gauges : []) {
      const level = levels(gauge, now);
      if (!gauge.lid || !(level.now || level.ahead)) continue;
      if (!Number.isFinite(Number(gauge.latitude)) || !Number.isFinite(Number(gauge.longitude))) continue;
      kept.set(gauge.lid, {
        lid: gauge.lid, name: String(gauge.name || gauge.lid).trim(), lat: Number(gauge.latitude), lng: Number(gauge.longitude),
        state: gauge.state?.abbreviation || null, level, flood: null, usgs: false,
      });
    }
  }
  if (!statesRead.size && lastError) throw lastError;
  // Flood stages and what flooding there does, for the highest gauges first.
  const list = [...kept.values()].sort((a, b) => Math.max(b.level.now, b.level.ahead) - Math.max(a.level.now, a.level.ahead));
  let detailed = 0;
  for (const gauge of list) {
    const known = details.get(gauge.lid);
    if (known && now - known.at < DETAIL_KEEP_MS) {
      Object.assign(gauge, known.value);
      continue;
    }
    if (detailed >= DETAILS_PER_RUN) continue;
    detailed += 1;
    try {
      const detail = await readJson(`${API}/${encodeURIComponent(gauge.lid)}`, robotsFor);
      const value = {
        flood: detail?.flood || null,
        usgs: Boolean(detail?.usgsId) || (detail?.dataAttribution || []).some((source) => /USGS|Geological Survey/i.test(source?.title || '')),
      };
      details.set(gauge.lid, { at: now, value });
      Object.assign(gauge, value);
    } catch { /* the row goes out without its flood stages */ }
  }
  if (details.size > 2000) details.clear();
  return { gauges: list, states: statesRead };
}

function amount(value, unit) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= -999) return null;
  return `${Math.round(number * 10) / 10} ${unit || 'ft'}`;
}

function clock(at, timeZone) {
  const time = Date.parse(at || '');
  if (!Number.isFinite(time)) return null;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone || 'America/Los_Angeles', weekday: 'short', hour: 'numeric', minute: '2-digit',
  }).format(new Date(time));
}

// What flooding does at the highest stage the river reaches now or in its forecast (the service's own impact lines).
function impactAt(flood, stage) {
  const impacts = (Array.isArray(flood?.impacts) ? flood.impacts : [])
    .filter((impact) => Number.isFinite(Number(impact?.stage)) && impact.statement && Number(impact.stage) <= stage)
    .sort((a, b) => Number(b.stage) - Number(a.stage));
  if (!impacts.length) return null;
  const text = String(impacts[0].statement).replace(/\s+/g, ' ').trim();
  return { stage: Number(impacts[0].stage), text: text.length > 320 ? `${text.slice(0, 319).trimEnd()}…` : text };
}

/** The rows for one county region (or a region from before the tiers) from this run's gauges. */
function riverRows(region, gauges) {
  const rows = [];
  const byCounty = countyKeyed(region);
  for (const gauge of gauges || []) {
    const distance = kmFromRegion(region, gauge.lat, gauge.lng);
    if (distance > (byCounty ? EDGE_KM : WITHIN_KM)) continue;
    const { now: nowLevel, ahead, observed, forecast } = gauge.level;
    const unit = observed.primaryUnit || forecast.primaryUnit || gauge.flood?.stageUnits || 'ft';
    const reading = amount(observed.primary, observed.primaryUnit || unit);
    const nowWords = nowLevel ? WORDS[Object.keys(LEVEL).find((key) => LEVEL[key] === nowLevel)] : null;
    const aheadWords = ahead > nowLevel ? WORDS[Object.keys(LEVEL).find((key) => LEVEL[key] === ahead)] : null;
    let title;
    if (nowWords && aheadWords) title = `${gauge.name}: ${nowWords}${reading ? ` (${reading})` : ''}, ${aheadWords} forecast`;
    else if (nowWords) title = `${gauge.name}: ${nowWords}${reading ? ` (${reading})` : ''}`;
    else title = `${gauge.name}: ${aheadWords} forecast`;
    const minor = Number(gauge.flood?.categories?.minor?.stage);
    const floodStage = unit === 'ft' && Number.isFinite(minor) && minor > 0 ? ` Flood stage ${amount(minor, 'ft')}.` : '';
    const when = clock(observed.validTime, region.timezone);
    const crest = amount(forecast.primary, forecast.primaryUnit || unit);
    const crestWhen = clock(forecast.validTime, region.timezone);
    const highest = Math.max(Number(observed.primary) || -Infinity, Number(forecast.primary) || -Infinity);
    const impact = unit === 'ft' ? impactAt(gauge.flood, highest) : null;
    const body = [
      reading && when ? `Reading ${reading} at ${when}.${floodStage}` : floodStage.trim() || null,
      crest && crestWhen && forecast.floodCategory && LEVEL[forecast.floodCategory] ? `Forecast ${crest} by ${crestWhen}.` : null,
      impact ? `At ${amount(impact.stage, 'ft')}: ${impact.text}` : null,
      `National Water Prediction Service (NOAA)${gauge.usgs ? '; readings by the U.S. Geological Survey' : ''}.`,
    ].filter(Boolean).join(' ');
    // Priority 1 (the alert strip's first pick within a severity): flooding now inside the region's own county (a
    // region from before the tiers: within its reach). A gauge across the county line, near flood stage or only
    // forecast to flood is listed at 2.
    const own = !byCounty || distance === 0;
    rows.push({
      source: SOURCE, feedId: gauge.lid, category: 'safety', priority: nowLevel >= LEVEL.minor && own ? 1 : 2,
      rank: byCounty ? km(region, gauge.lat, gauge.lng) : distance, title, body, url: `${PAGE}${encodeURIComponent(gauge.lid)}`,
    });
  }
  return rows;
}

module.exports = { SOURCE, readGauges, riverRows, boxOf };
