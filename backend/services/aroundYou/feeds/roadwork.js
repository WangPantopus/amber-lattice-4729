/**
 * State road projects near a region, from the federal registry of work zone feeds (WZDx). Only feeds the registry marks
 * active and keyless, in WZDx version 4; each feed is read once a run for all of its state's regions. Kept: a project
 * that has started or starts within 14 days, has not ended, and lies within 40 km of the centre. A state whose feed has
 * no usable dates gives none. Washington's open feed is a list of planned projects.
 *
 * Washington's live highway alerts (closures, lane restrictions, construction, pass conditions) come from WSDOT's
 * Traveler Information API when the server has WSDOT_ACCESS_CODE (a free code WSDOT issues by email; set by the
 * founder). Without one they are not read. Kept: construction, maintenance and closure alerts that have started or
 * start within 14 days, in a Washington county region or 10 km from it (elsewhere 40 km from the centre).
 *
 * Link: the state's traveler map (a work zone feed has no page per project), else the federal list of them.
 */

const { createHash } = require('crypto');
const { readJson } = require('./http');
const { guardedFetch } = require('../guardedFetch');
const { kmFromRegion, countyKeyed, dayLabel } = require('./place');
const { STATE_CODES, stateName } = require('../../../utils/usState');

const REGISTRY = 'https://data.transportation.gov/resource/69qe-yiui.json';
const WITHIN_KM = 40;
// A county region (four tiers) measures from the county's outline: projects in the county and this close to it.
const COUNTY_WITHIN_KM = 10;
const AHEAD_MS = 14 * 24 * 3_600_000;
const FALLBACK_PAGE = 'https://www.fhwa.dot.gov/trafficinfo/';
const FALLBACK_AGENCY = 'Federal Highway Administration';
// Who runs each traveler map: a road row's link reads "Read at <agency>".
const AGENCIES = {
  AZ: 'Arizona DOT', DE: 'Delaware DOT', FL: 'Florida DOT', HI: 'Hawaii DOT', IA: 'Iowa DOT',
  ID: 'Idaho Transportation Department', IN: 'Indiana DOT', KS: 'Kansas DOT', KY: 'Kentucky Transportation Cabinet',
  LA: 'Louisiana DOTD', MD: 'Maryland DOT', ME: 'New England 511', MN: 'Minnesota DOT', MO: 'Missouri DOT',
  MS: 'Mississippi DOT', ND: 'North Dakota DOT', NH: 'New England 511', NJ: 'New Jersey DOT', NY: 'New York State DOT',
  OK: 'Oklahoma DOT', OR: 'Oregon DOT', TX: 'Texas DOT', VT: 'New England 511', WA: 'Washington State DOT',
  WI: 'Wisconsin DOT',
};

// The agency a road row's link opens, from its source ("roadwork:fl").
function roadAgency(source) {
  const state = String(source || '').split(':')[1]?.toUpperCase();
  return (TRAVEL_PAGES[state] && AGENCIES[state]) || FALLBACK_AGENCY;
}
// Each state's own traveler map, checked by hand on 2026-11-24.
const TRAVEL_PAGES = {
  AZ: 'https://www.az511.gov/',
  DE: 'https://deldot.gov/map/',
  FL: 'https://fl511.com/',
  HI: 'https://hidot.hawaii.gov/highways/',
  IA: 'https://www.511ia.org/',
  ID: 'https://511.idaho.gov/',
  IN: 'https://511in.org/',
  KS: 'https://www.kandrive.gov/',
  KY: 'https://goky.ky.gov/',
  LA: 'https://www.511la.org/',
  MD: 'https://chart.maryland.gov/',
  ME: 'https://newengland511.org/',
  MN: 'https://511mn.org/',
  MO: 'https://traveler.modot.org/map/',
  MS: 'https://www.mdottraffic.com/',
  ND: 'https://travel.dot.nd.gov/',
  NH: 'https://newengland511.org/',
  NJ: 'https://511nj.org/',
  NY: 'https://511ny.org/',
  OK: 'https://oktraffic.org/',
  OR: 'https://www.tripcheck.com/',
  TX: 'https://drivetexas.org/',
  VT: 'https://newengland511.org/',
  WA: 'https://wsdot.com/travel/real-time/map/',
  WI: 'https://511wi.gov/',
};
const IMPACT = {
  'all-lanes-closed': 'All lanes closed',
  'some-lanes-closed': 'Some lanes closed',
  'all-lanes-open': 'All lanes open',
  'alternating-one-way': 'One lane, taking turns',
  'some-lanes-closed-merge-left': 'Some lanes closed',
  'some-lanes-closed-merge-right': 'Some lanes closed',
  'some-lanes-closed-split': 'Some lanes closed',
  'flagging': 'Flaggers on the road',
  'temporary-traffic-signal': 'A temporary traffic signal',
};
const DONE = new Set(['completed', 'cancelled', 'canceled']);

const CODE_BY_NAME = new Map([...STATE_CODES].map((code) => [String(stateName(code) || '').toLowerCase(), code]));

// "New Hampshire, Vermont, Maine" -> ['NH', 'VT', 'ME'].
function statesOf(entry) {
  return String(entry.state || '').split(',').map((name) => CODE_BY_NAME.get(name.trim().toLowerCase())).filter(Boolean);
}

// The registry's open feeds: active, keyless, WZDx 4, https. { url, organization, states }.
async function readRegistry() {
  const entries = await readJson(REGISTRY);
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => String(entry.active) === 'true' || entry.active === true)
    .filter((entry) => !(String(entry.needapikey) === 'true' || entry.needapikey === true))
    .filter((entry) => /^4(\.|$)/.test(String(entry.version || '')))
    .map((entry) => ({
      url: typeof entry.url === 'object' ? entry.url?.url : entry.url,
      organization: entry.issuingorganization || null,
      states: statesOf(entry),
    }))
    .filter((entry) => entry.states.length && /^https:\/\//i.test(String(entry.url || '')));
}

// A state's feed address comes from the federal registry, not from us, so it is read through the fetch guard: public
// addresses only, checked on every connection and redirect, redirects only within the same site.
async function readFeedEvents(entry) {
  const answer = await guardedFetch(entry.url, { accept: 'application/json, application/geo+json' });
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status} from ${new URL(answer.url).host}`);
  const data = JSON.parse(answer.body.toString('utf8'));
  return Array.isArray(data?.features) ? data.features : [];
}

function points(geometry) {
  const out = [];
  const walk = (value) => {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
      out.push([value[1], value[0]]);
      return;
    }
    value.forEach(walk);
  };
  walk(geometry?.coordinates);
  return out;
}

function parseDate(value) {
  const at = Date.parse(String(value || ''));
  return Number.isFinite(at) ? at : null;
}

function cleanDescription(text) {
  return String(text || '')
    .replace(/\s*Last updated\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.;,\s]+$/, '');
}

function eventId(feature, details, start) {
  if (feature.id != null && String(feature.id).trim()) return String(feature.id).trim();
  return createHash('sha256').update(`${details.data_source_id || ''}|${details.description || ''}|${start}`).digest('hex').slice(0, 32);
}

// The rows for one region from one state's feed.
function roadworkRows(region, entry, features, now = Date.now()) {
  const state = String(region.state || '').toUpperCase();
  const rows = [];
  for (const feature of features) {
    const props = feature?.properties || {};
    const details = props.core_details || {};
    if (DONE.has(String(props.event_status || '').toLowerCase())) continue;
    const start = parseDate(props.start_date);
    const end = parseDate(props.end_date);
    if (!start || start > now + AHEAD_MS) continue;
    if (end && end <= now) continue;
    const near = points(feature.geometry).reduce((best, [lat, lng]) => Math.min(best, kmFromRegion(region, lat, lng)), Infinity);
    if (!(near <= (countyKeyed(region) ? COUNTY_WITHIN_KM : WITHIN_KM))) continue;
    const roads = (Array.isArray(details.road_names) ? details.road_names : []).filter(Boolean).join(' / ');
    const description = cleanDescription(details.description);
    const firstRoad = String(details.road_names?.[0] || '').toLowerCase();
    let title = description || `${roads}: ${String(details.event_type || 'road work').replace(/-/g, ' ')}`;
    if (description && roads && firstRoad && !description.toLowerCase().includes(firstRoad)) title = `${roads}: ${description}`;
    if (!title.trim()) continue;
    const when = start > now
      ? `Starts ${dayLabel(new Date(start), region.timezone)}`
      : `Started ${dayLabel(new Date(start), region.timezone, { year: now - start > 300 * 24 * 3_600_000 })}`;
    const ends = end ? `; ends ${dayLabel(new Date(end), region.timezone, { year: true })}` : '';
    const impact = IMPACT[String(props.vehicle_impact || '').toLowerCase()];
    // The agency is the link's name ("Read at Florida DOT"), so the body is the dates and the lanes.
    const body = `${when}${ends}.${impact ? ` ${impact}.` : ''}`;
    rows.push({
      source: `roadwork:${state.toLowerCase()}`,
      feedId: eventId(feature, details, props.start_date),
      category: 'community_resource',
      priority: 2,
      rank: near,
      title,
      body,
      url: TRAVEL_PAGES[state] || FALLBACK_PAGE,
    });
  }
  // One project is often several segments with the same words (Iowa lists US-34's seven): the nearest one stands for
  // them all.
  const seen = new Set();
  return rows.sort((a, b) => a.rank - b.rank).filter((row) => {
    const key = `${row.title}\n${row.body}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── WSDOT (Washington) live highway alerts ─────────────────────────────────

const WSDOT_ALERTS = 'https://wsdot.wa.gov/Traffic/api/HighwayAlerts/HighwayAlertsREST.svc/GetAlertsAsJson';
const WSDOT_KINDS = /construction|maintenance|closure|restriction|lane|bridge|road work|pass/i;

// WCF dates: "/Date(1764720000000-0800)/".
function wcfDate(value) {
  const match = /\/Date\((-?\d+)/.exec(String(value || ''));
  return match ? Number(match[1]) : null;
}

/** WSDOT's current alerts, or null when the server has no access code. Read through the fetch guard. */
async function readWsdotAlerts() {
  const code = String(process.env.WSDOT_ACCESS_CODE || '').trim();
  if (!code) return null;
  const answer = await guardedFetch(`${WSDOT_ALERTS}?AccessCode=${encodeURIComponent(code)}`, { accept: 'application/json' });
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status} from wsdot.wa.gov`);
  const data = JSON.parse(answer.body.toString('utf8'));
  return Array.isArray(data) ? data : [];
}

/** The rows for one Washington region from WSDOT's alerts. */
function wsdotRows(region, alerts, now = Date.now()) {
  if (String(region.state || '').toUpperCase() !== 'WA' || !Array.isArray(alerts)) return [];
  const limit = countyKeyed(region) ? COUNTY_WITHIN_KM : WITHIN_KM;
  const rows = [];
  for (const alert of alerts) {
    const kind = `${alert.EventCategory || ''} ${alert.HeadlineDescription || ''}`;
    if (!WSDOT_KINDS.test(kind)) continue;
    const start = wcfDate(alert.StartTime);
    const end = wcfDate(alert.EndTime);
    if (start && start > now + AHEAD_MS) continue;
    if (end && end <= now) continue;
    const ends = [alert.StartRoadwayLocation, alert.EndRoadwayLocation]
      .filter((place) => Number.isFinite(Number(place?.Latitude)) && Number.isFinite(Number(place?.Longitude))
        && !(Number(place.Latitude) === 0 && Number(place.Longitude) === 0));
    const near = ends.reduce((best, place) => Math.min(best, kmFromRegion(region, Number(place.Latitude), Number(place.Longitude))), Infinity);
    if (!(near <= limit)) continue;
    const road = alert.StartRoadwayLocation?.RoadName;
    const headline = String(alert.HeadlineDescription || '').replace(/\s+/g, ' ').trim();
    if (!headline) continue;
    const title = road && !headline.toLowerCase().includes(String(road).toLowerCase()) ? `${road}: ${headline}` : headline;
    const when = start
      ? (start > now ? `Starts ${dayLabel(new Date(start), region.timezone)}` : `Started ${dayLabel(new Date(start), region.timezone)}`)
      : null;
    const until = end ? `; ends ${dayLabel(new Date(end), region.timezone, { year: true })}` : '';
    rows.push({
      source: 'roadwork:wa',
      feedId: `wsdot:${alert.AlertID}`,
      category: 'community_resource',
      priority: 1,
      rank: near,
      title: title.length > 200 ? `${title.slice(0, 199)}…` : title,
      body: when ? `${when}${until}.` : null,
      url: TRAVEL_PAGES.WA,
    });
  }
  return rows;
}

module.exports = {
  readRegistry, readFeedEvents, roadworkRows, roadAgency, statesOf, TRAVEL_PAGES, readWsdotAlerts, wsdotRows,
};
