/**
 * Place Section Adapters (Phase 2)
 *
 * Per-section providers for the launch-set sections that were
 * BUILD_PENDING after wave 0/1. Each compose* returns serialized
 * envelopes and NEVER throws — failures degrade to that section's
 * error/unavailable status. All remote fetches go through
 * placeSectionCache.readThrough (Phase 0), so each section gets its
 * Step-1 freshness budget + stale-serve for free.
 *
 *   sunrise_sunset         Open-Meteo daily (keyless)        ~6 h cache
 *   lead_radon             CountyRadonZone table (mig. 158)  local read
 *                          + Home.year_built lead screening
 *   rent_band              HudFmr table (mig. 158)           local read
 *   drinking_water         EPA water service areas + SDWIS   90 d cache
 *   environmental_hazards  EPA ECHO get_facilities           90 d cache
 *
 * `incentives` stays BUILD_PENDING: DSIRE's API is license-gated
 * (programs.dsireusa.org returns "Access denied" without one) and
 * hand-curated federal copy would rot — no trustworthy free source.
 *
 * County resolution: the Census geocoder (already used by
 * neighborhoodProfileService) gives state+county FIPS for the home's
 * lat/lng; that lookup is itself cached per home for 90 days.
 */

const { createHash } = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { encodeGeohash } = require('../utils/geohash');
const { GeoCache } = require('../utils/geoCache');
const { serializePlaceSection } = require('../serializers/placeIntelligenceSerializer');
const { readThrough, writeRow } = require('./placeSectionCache');
const { readResponse, hasData } = require('./external/cacheHelper');
const { resolveHomeTimezone } = require('../utils/timezone');
const { geocodeToTract } = require('./ai/neighborhoodProfileService');
const { fetchHeatRisk } = require('./external/heatRisk');
const { fetchHeatIndexDays } = require('./external/nwsHeatIndex');
const { buildHeatColdOutlook } = require('./heatColdEngine');
const nfipPremiumService = require('./nfipPremiumService');
const ballotSummary = require('./ballot/summary');
const ballotGovernments = require('./ballot/governments');
const ballotReference = require('./ballot/referenceData');
const { isConnecticutPlanningRegion, legacyCountyForTown } = require('../data/connecticutTowns');
const LOCAL_GOVERNMENTS = require('../data/localGovernments.json');

const DAY_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

function homeLatLng(home) {
  // Number(null) is 0, so missing coordinates would otherwise read as 0,0.
  if (home.map_center_lat == null || home.map_center_lng == null
    || String(home.map_center_lat).trim() === '' || String(home.map_center_lng).trim() === '') return null;
  const lat = Number(home.map_center_lat);
  const lng = Number(home.map_center_lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  return null;
}

async function fetchJson(url, options = {}) {
  const host = new URL(url).hostname;
  let policy;
  if (host === 'geocoding.geo.census.gov') {
    policy = { provider: 'CENSUS_GEOGRAPHIES', isUsable: (data) => {
      const town = data?.result?.geographies?.['County Subdivisions']?.[0];
      return town?.STATE === '09' && /^\d{5}$/.test(String(town.COUSUB || ''));
    } };
  } else if (host === 'earthquake.usgs.gov') {
    policy = { provider: 'USGS_DESIGN', isUsable: (data) => Boolean(SDC_PHRASES[String(data?.response?.data?.sdc || '').toUpperCase()]) };
  } else if (host === 'imagery.geoplatform.gov') {
    policy = { provider: 'USFS_WHP', isUsable: (data) => !data?.error && hasData(data?.value) && data.value !== 'NoData' };
  } else if (host === 'services.arcgis.com') {
    policy = { provider: 'EPA_SERVICE_AREA', maxAgeMs: 90 * DAY_MS,
      isUsable: (data) => !data?.error && hasData(data?.features) };
  } else if (host === 'data.epa.gov') {
    policy = { provider: 'EPA_SDWIS', maxAgeMs: 90 * DAY_MS, isUsable: (data) => Array.isArray(data) && hasData(data) };
  }
  if (!policy) return fetchJsonLive(url, options);
  const { response } = await readResponse({ ...policy, url, fetch: () => fetchJsonLive(url, options) });
  return response;
}

async function fetchJsonLive(url, { headers } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // These are read-only public-data requests. EPA occasionally answers a
    // healthy query with a transient 500; retry once inside the SAME timeout
    // instead of dropping the whole card or starting a county fallback.
    // A provider asking us to wait (or throttling us) keeps its own policy.
    for (let attempt = 0; ; attempt += 1) {
      const res = await fetch(url, { signal: controller.signal, headers });
      if (res.ok) return await res.json();
      if (attempt > 0 || ![500, 502, 503, 504].includes(res.status)
        || res.headers?.get?.('retry-after')) throw new Error(`HTTP ${res.status}`);
      await res.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } finally {
    clearTimeout(timer);
  }
}

// ── County FIPS for a point (geocoder, cached ~permanently) ──
//
// Keyed on LOCATION, never on the home row. County assignment is a fact
// about coordinates, so a home-scoped key was both redundant and unsafe:
// Scout composes against a synthetic home with `id: null`, and
// `home:${home.id}` stringified that to the literal "home:null" — one
// global cache row, TTL a year, shared by every Scout request in the
// deployment. The first address anyone scouted pinned its county, and
// every later report priced rent, radon and drinking water for that
// stranger's county instead. A geohash-5 cell is ~5 km, far finer than
// any county, so this is also a better key for real homes.
// (This tree keys at geohash-7, ~150 m, and single-flights concurrent
// callers — radon, rent band, water — so one geocoder call serves them.)
// ── County FIPS for a point (geocoder, cached ~1 yr per geohash-7) ──
// Single-flight: several composers (radon, rent band, water) ask for the
// county of the same point at the same moment; one geocoder call serves
// them all instead of three cache misses racing.
const countyInFlight = new Map();
// A point's county doesn't change, and Today, the address calendar and these
// sections ask for the same few points on every load. Each ask was a cache-row
// read, and the calendar's county rules waited for it, so a county this process
// has resolved is also kept here for a day (not under Jest, which mocks the row).
const COUNTY_MEMO_MS = 24 * 60 * 60 * 1000;
const countyMemo = new GeoCache(2000);

async function homeCountyFips(home) {
  // A caller that already resolved the tract (the anonymous preview shares
  // ONE resolution across the census teaser, the money lead and these
  // adapters) passes the county straight through — no second geocoder hit.
  // '' means "the shared resolution already ran and could not place the
  // point": honour that rather than hitting a failing geocoder again. It may
  // still be on its way (a promise), and only the sections that need it wait.
  const given = home ? await home.county_fips : null;
  if (typeof given === 'string') return /^\d{5}$/.test(given) ? given : null;
  const ll = homeLatLng(home);
  if (!ll) return null;
  const pointKey = `geo:${encodeGeohash(ll.lat, ll.lng, 7)}`;
  const remembered = countyMemo.get(pointKey);
  if (remembered) return remembered;
  if (countyInFlight.has(pointKey)) return countyInFlight.get(pointKey);
  const run = lookupCountyFips(home, ll, pointKey)
    .then((fips) => {
      if (fips && process.env.NODE_ENV !== 'test') countyMemo.set(pointKey, fips, COUNTY_MEMO_MS);
      return fips;
    })
    .finally(() => countyInFlight.delete(pointKey));
  countyInFlight.set(pointKey, run);
  return run;
}

async function lookupCountyFips(home, ll, pointKey) {
  try {
    // Keyed by the point (geohash-7, ~150 m), not the home: county is a
    // fact about land, so claimed homes and the anonymous preview share
    // one row and no per-home / per-search key is ever written.
    const { payload } = await readThrough({
      cacheKey: pointKey,
      sectionId: '_county_fips',
      reuseStored: true,
      // Preserve this stable assignment; reuseStored controls retention.
      ttlMs: 365 * DAY_MS,
      fetch: async () => {
        const tract = await geocodeToTract(ll.lat, ll.lng);
        if (!tract || !tract.stateCode || !tract.countyCode) return null;
        return { county_fips: `${tract.stateCode}${tract.countyCode}` };
      },
    });
    return (payload && payload.county_fips) || null;
  } catch (err) {
    logger.warn('placeSections: county fips failed', { homeId: home.id, error: err.message });
    return null;
  }
}

// ── Connecticut: the old county for a point, through its town ──
// Since 2022 the geocoder places Connecticut in planning regions, but
// EPA's radon map and drinking-water records still use the eight old
// counties, and a planning region spans several of them. The town decides:
// every town lies wholly inside one old county (data/connecticutTowns.js).
// Asked only for Connecticut points; cached like the county itself.
async function connecticutLegacyCounty(home) {
  const ll = homeLatLng(home);
  if (!ll) return null;
  try {
    const { payload } = await readThrough({
      cacheKey: `geo:${encodeGeohash(ll.lat, ll.lng, 7)}`,
      sectionId: '_ct_legacy_county',
      reuseStored: true,
      ttlMs: 365 * DAY_MS,
      fetch: async () => {
        const data = await fetchJson(
          'https://geocoding.geo.census.gov/geocoder/geographies/coordinates'
          + `?x=${ll.lng}&y=${ll.lat}&benchmark=Public_AR_Current&vintage=Current_Current`
          + '&layers=County%20Subdivisions&format=json',
        );
        const town = data?.result?.geographies?.['County Subdivisions']?.[0];
        return town && town.STATE === '09' ? legacyCountyForTown(town.COUSUB) : null;
      },
    });
    return payload || null;
  } catch (err) {
    logger.warn('placeSections: connecticut town failed', { homeId: home.id, error: err.message });
    return null;
  }
}

// ── NFIP premiums at a point (the anonymous preview and Scout) ──
// Both have coordinates and a geocoded tract but no Home row. OpenFEMA
// files Connecticut policies under the old counties, so a planning-region
// tract is read as `<old county><tract>` (the 2022 change kept the tract
// codes), and a tract too thin to compare falls back to that old county,
// labeled county-wide: what the Place flood section shows a Connecticut
// home. No town, no benchmark. Other states read the tract alone (the
// Place flood section falls back to the county in every state).
// Cache reads only. Resolves to { scope, county_name, data } or null.
async function nfipBenchmarkAt({ lat, lng, tractId }, { enqueue }) {
  const id = String(tractId || '');
  const ready = (benchmark, scope, countyName = null) => (benchmark.status === 'ready'
    ? { scope, county_name: countyName, data: benchmark.data }
    : null);
  if (!isConnecticutPlanningRegion(id.slice(0, 5))) {
    return ready(await nfipPremiumService.getTractBenchmark(id, { enqueue }), 'census tract');
  }
  const legacy = await connecticutLegacyCounty({ map_center_lat: lat, map_center_lng: lng });
  if (!legacy) return null;
  const tract = await nfipPremiumService.getTractBenchmark(`${legacy.county_fips}${id.slice(5)}`, { enqueue });
  if (tract.status !== 'suppressed') return ready(tract, 'census tract');
  const county = await nfipPremiumService.getCountyBenchmark(legacy.county_fips, { enqueue });
  return ready(county, 'county', legacy.county_name ? `${legacy.county_name} County` : null);
}

async function hudFmrRow(countyFips) {
  const { data, error } = await supabaseAdmin
    .from('HudFmr')
    .select('county_fips, fiscal_year, county_name, state_abbr, area_name, fmr_lo, fmr_hi')
    .eq('county_fips', countyFips)
    .order('fiscal_year', { ascending: false })
    .limit(1)
    .maybeSingle();
  // A failed read isn't "no HUD rent for this county": the section says it couldn't load.
  if (error) throw new Error(error.message);
  return data || null;
}

// ════════════════════════════════════════════════════════════
// sunrise_sunset — Open-Meteo daily, keyless
// ════════════════════════════════════════════════════════════
// Open-Meteo writes every time in ONE fixed offset for the whole reply (the
// zone's offset when asked), so across a DST change its "local" times are an
// hour off on the other side of it: asked at 01:52 PDT on November 1, it gave
// that day's 6:50 AM PST sunrise as "07:50". The section therefore keeps the
// instants, rebuilt with the reply's own offset, and writes the wall clock
// from them in the place's zone. The cache is per local date: keyed by the
// cell alone, it served October 31's times as today's for hours into
// November 1.
const SUN_TTL_MS = 6 * 60 * 60 * 1000;

function localDate(timeZone, at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

// "YYYY-MM-DDTHH:MM" for an instant on the place's wall clock.
function wallClock(iso, timeZone) {
  const at = Date.parse(iso || '');
  if (!Number.isFinite(at)) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// The cached payload as the section ships it: the wall clock is rebuilt from
// the instants at read time, so it's right whenever the row was fetched.
function sunData(payload, timeZone) {
  const sunrise = payload.sunrise_utc ? wallClock(payload.sunrise_utc, timeZone) : null;
  const sunset = payload.sunset_utc ? wallClock(payload.sunset_utc, timeZone) : null;
  return {
    ...payload,
    sunrise: sunrise || payload.sunrise,
    sunset: sunset || payload.sunset,
    time_zone: timeZone,
  };
}

async function composeSunriseSunset(home) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('sunrise_sunset', { status: 'unavailable' })];

  try {
    // geohash-5 (~5 km): sun times don't move within a cell; 6 h budget
    // keeps the day fresh without a per-minute fetch.
    const gh5 = encodeGeohash(ll.lat, ll.lng, 5);
    const timeZone = resolveHomeTimezone(home);
    const today = localDate(timeZone);
    const read = (date, fetch) => readThrough({ cacheKey: `geo:${gh5}:${date}`, sectionId: 'sunrise_sunset', ttlMs: SUN_TTL_MS, fetch });
    let result;
    try {
      result = await read(today, async () => {
        const data = await fetchJson(
          `https://api.open-meteo.com/v1/forecast?latitude=${ll.lat}&longitude=${ll.lng}` +
          `&daily=sunrise,sunset,daylight_duration&timezone=auto&start_date=${today}&end_date=${today}`,
        );
        const d = data && data.daily;
        if (!d || !d.sunrise || !d.sunrise[0]) return null;
        // Instants only when the reply states its offset; without it the
        // provider's wall clock is all there is. Required here, as the Today
        // providers are elsewhere: the context cache chain loads on first use.
        const { localToUtcIso } = require('./context/providers/openMeteo');
        const offset = Number(data.utc_offset_seconds);
        const instant = (local) => (data.utc_offset_seconds != null && Number.isFinite(offset)
          ? localToUtcIso(local, offset) || null : null);
        return {
          date: (d.time && d.time[0]) || today,
          sunrise: d.sunrise[0],
          sunset: d.sunset[0],
          sunrise_utc: instant(d.sunrise[0]),
          sunset_utc: instant(d.sunset[0]),
          daylight_minutes: Math.round((Number(d.daylight_duration && d.daylight_duration[0]) || 0) / 60),
        };
      });
    } catch (err) {
      // Today's times couldn't be read: yesterday's, if cached, labeled stale
      // with their own date, never as today's.
      const yesterday = localDate(timeZone, new Date(Date.now() - DAY_MS));
      result = await read(yesterday, () => { throw err; });
      result = { ...result, stale: true };
    }
    const { payload, fetchedAt, stale } = result;
    if (!payload) return [serializePlaceSection('sunrise_sunset', { status: 'unavailable' })];
    return [serializePlaceSection('sunrise_sunset', {
      asOf: fetchedAt,
      status: stale ? 'stale' : 'ready',
      data: sunData(payload, timeZone),
    })];
  } catch (err) {
    logger.warn('placeSections: sunrise failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('sunrise_sunset', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// heat_cold — NWS HeatRisk (CONUS) + the freeze line
// ════════════════════════════════════════════════════════════
// The national replacement for seasonalEngine's two-city gate. Heat comes
// from the NWS HeatRisk ImageServer; cold is derived from the temperature
// forecast the caller fetches for the weather section, so the freeze half
// costs no extra provider call. `forecast` may be a promise: the heat reads
// don't need it, so they go out while it is still loading.
//
// HeatRisk is published once daily, so a 6 h budget at geohash-5 (~5 km,
// twice the raster's 2.5 km cell) keeps the day fresh while collapsing a
// whole neighbourhood onto one fetch.
async function composeHeatCold(home, forecast) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('heat_cold', { status: 'unavailable' })];

  try {
    const gh5 = encodeGeohash(ll.lat, ll.lng, 5);
    let payload = null;
    let fetchedAt = null;
    let stale = false;
    try {
      ({ payload, fetchedAt, stale } = await readThrough({
        cacheKey: `geo:${gh5}`,
        sectionId: 'heat_cold',
        ttlMs: 6 * 60 * 60 * 1000,
        // A genuine out-of-CONUS gap ({days:[], covered:false}) IS cached —
        // re-asking NWS about Honolulu every request buys nothing. A FAILURE
        // throws: the last reading answers for it, and a gap is never stored
        // for the whole cell because NWS was down.
        fetch: () => fetchHeatRisk(ll.lat, ll.lng, { throwOnFailure: true }),
      }));
    } catch (err) {
      // A timeout cools the provider down for every caller; treat that like
      // a failed fetch so the heat index can still answer.
      logger.warn('placeSections: heat risk failed', { homeId: home.id, error: err.message });
    }

    // Null payload = the NWS fetch failed (see above). The freeze half still
    // works off the temperature forecast, so the section degrades to
    // `partial` with an honest reason rather than claiming a coverage gap.
    const heatFetchFailed = payload == null;

    // HeatRisk has no reading here (Alaska, Hawaii, the territories) or is
    // down: the NWS heat index forecast stands in for the heat half. An
    // answer is cached for 3 h; a failure isn't, and the card says so.
    let heatIndex = null;
    if (heatFetchFailed || !payload.covered) {
      try {
        ({ payload: heatIndex } = await readThrough({
          cacheKey: `geo:${gh5}`,
          sectionId: '_nws_heat_index',
          ttlMs: 3 * 60 * 60 * 1000,
          fetch: () => fetchHeatIndexDays(ll.lat, ll.lng, { throwOnFailure: true }),
        }));
      } catch (err) {
        logger.warn('placeSections: heat index failed', { homeId: home.id, error: err.message });
      }
    }

    const weather = await forecast;
    const outlook = buildHeatColdOutlook({
      heatRisk: heatFetchFailed ? null : payload,
      heatRiskFailed: heatFetchFailed,
      heatIndex,
      weather,
      home,
      timezone: (weather && weather.timezone) || null,
    });

    if (!outlook) {
      return [serializePlaceSection('heat_cold', {
        status: 'unavailable',
        unavailableReason: 'No temperature forecast for this area yet.',
      })];
    }

    const forecastLabel = (weather && weather.source_label) || null;
    const heatLabel = { heatrisk: 'NWS HeatRisk', heat_index: 'NWS heat index' }[outlook.heat_source];
    return [serializePlaceSection('heat_cold', {
      asOf: fetchedAt,
      status: stale ? 'stale' : 'ready',
      // Without a heat reading from either source the freeze half still
      // works, so the section is genuinely partial rather than unavailable.
      coverage: outlook.heat_source ? 'full' : 'partial',
      unavailableReason: outlook.heat_note,
      source: [heatLabel, forecastLabel].filter(Boolean).join(' · ') || 'Weather forecast',
      data: outlook,
    })];
  } catch (err) {
    logger.warn('placeSections: heat_cold failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('heat_cold', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// lead_radon — EPA radon zone (county) + lead-paint screening (year built)
// ════════════════════════════════════════════════════════════
// EPA prevalence of lead-based paint by era: pre-1960 ~69–87%,
// 1960–1977 ~24%, banned for residential use in 1978.
function leadRiskForYear(yearBuilt) {
  if (!Number.isFinite(yearBuilt)) return 'possible';
  if (yearBuilt < 1960) return 'likely';
  if (yearBuilt < 1978) return 'possible';
  return 'unlikely';
}

const RADON_ZONE_PHRASES = {
  1: 'highest radon potential (zone 1)',
  2: 'moderate radon potential (zone 2)',
  3: 'low radon potential (zone 3)',
};

function leadRadonSummary(yearBuilt, risk, zone) {
  const lead = Number.isFinite(yearBuilt)
    ? (risk === 'unlikely'
      ? (yearBuilt === 1978 ? 'Built 1978 — the year lead paint was banned' : `Built ${yearBuilt} — after the 1978 lead-paint ban`)
      : `Built ${yearBuilt} — lead paint ${risk}; test before renovating`)
    : 'Build year unknown — assume lead paint is possible in older homes';
  const radon = zone
    ? `Your county has the ${RADON_ZONE_PHRASES[zone]}`
    : 'County radon zone unavailable for your area';
  return `${lead}. ${radon}.`;
}

// EPA's zones are a fixed table, so a county read once is kept for a day (not under Jest, which seeds it per test).
const radonMemo = new GeoCache(4000);

async function radonRow(countyFips) {
  const remembered = radonMemo.get(countyFips);
  if (remembered) return remembered;
  const { data, error } = await supabaseAdmin
    .from('CountyRadonZone')
    .select('zone, county_label')
    .eq('county_fips', countyFips)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (data && process.env.NODE_ENV !== 'test') radonMemo.set(countyFips, data, DAY_MS);
  return data || null;
}

async function composeLeadRadon(home) {
  try {
    let countyFips = await homeCountyFips(home);
    // EPA zoned Connecticut by its old counties; a planning region has no
    // single zone, so the town picks the county (null when it can't).
    if (isConnecticutPlanningRegion(countyFips)) {
      const legacy = await connecticutLegacyCounty(home);
      countyFips = legacy ? legacy.county_fips : null;
    }
    let zone = null;
    let countyName = null;
    if (countyFips) {
      const data = await radonRow(countyFips);
      zone = (data && data.zone) || null;
      countyName = typeof data?.county_label === 'string' ? data.county_label.trim() || null : null;
    }

    const yearBuilt = Number.isFinite(Number(home.year_built)) && Number(home.year_built) > 0
      ? Number(home.year_built)
      : null;
    const risk = leadRiskForYear(yearBuilt);

    if (yearBuilt == null && zone == null) {
      return [serializePlaceSection('lead_radon', {
        status: 'unavailable',
        unavailableReason: 'No build year on file and no county radon coverage for this area yet.',
      })];
    }

    return [serializePlaceSection('lead_radon', {
      status: yearBuilt != null && zone != null ? 'ready' : 'partial',
      coverage: zone == null ? 'partial' : 'full',
      data: {
        year_built: yearBuilt,
        lead_paint_risk: risk,
        radon_zone: zone,
        county_name: countyName,
        summary: leadRadonSummary(yearBuilt, risk, zone),
        disclaimer: 'Screening based on build year and county radon zone — not a test of this home. Test kits settle both.',
      },
    })];
  } catch (err) {
    logger.warn('placeSections: lead_radon failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('lead_radon', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// rent_band — HUD Fair Market Rents (county table, migration 158)
// ════════════════════════════════════════════════════════════
async function composeRentBand(home) {
  try {
    const countyFips = await homeCountyFips(home);
    const row = countyFips ? await hudFmrRow(countyFips) : null;
    if (!row) {
      return [serializePlaceSection('rent_band', {
        status: 'unavailable',
        unavailableReason: 'No HUD rent data for your county yet.',
      })];
    }

    // Default to the 2-bedroom band only when bedrooms is unknown — a
    // studio (0) is a real value and gets the efficiency band.
    const rawBedrooms = Number(home.bedrooms);
    const bedrooms = Number.isFinite(rawBedrooms) && home.bedrooms != null
      ? Math.min(4, Math.max(0, Math.round(rawBedrooms)))
      : 2;
    const fmrLo = row.fmr_lo[bedrooms];
    const fmrHi = row.fmr_hi[bedrooms];
    // HUD FMRs are 40th-percentile point estimates. Where HUD publishes a
    // genuine range (a handful of New England counties) it is used
    // verbatim — a Math.max against lo × 1.2 silently discarded HUD's own
    // upper figure in favour of a larger invented one. Only where HUD
    // prices the county at a single number does the band extend 20%
    // above it, and then the summary says so out loud.
    const hudPublishedRange = fmrHi > fmrLo;
    const bandLow = fmrLo;
    const bandHigh = hudPublishedRange ? fmrHi : Math.round(fmrLo * 1.2);
    const bedroomsLabel = bedrooms === 0 ? 'studio' : `${bedrooms}-bedroom`;
    const bandNote = hudPublishedRange
      ? `–$${fmrHi.toLocaleString('en-US')}/mo.`
      : '/mo; the band runs to about 20% above it.';

    return [serializePlaceSection('rent_band', {
      status: 'ready',
      data: {
        bedrooms,
        band_low: bandLow,
        band_high: bandHigh,
        // Full comparison track: efficiency floor to 20% over the 4BR top.
        market_low: Math.min(row.fmr_lo[0], bandLow),
        market_high: Math.max(row.fmr_hi[4] > row.fmr_lo[4] ? row.fmr_hi[4] : Math.round(row.fmr_hi[4] * 1.2), bandHigh),
        period: `FY ${row.fiscal_year}`,
        summary: `HUD's FY ${row.fiscal_year} fair market rent for a ${bedroomsLabel} in ${row.county_name} is $${fmrLo.toLocaleString('en-US')}${bandNote}`,
      },
    })];
  } catch (err) {
    logger.warn('placeSections: rent_band failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('rent_band', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// drinking_water — the public water system that serves this address
// ════════════════════════════════════════════════════════════
// EPA's Community Water Service Area Boundaries map each community water
// system's service area: 56% from state or utility records, the rest
// estimated by EPA's model (MIT licence, © 2025 US EPA). A point query names
// the system at the address, and EPA SDWIS gives that system's health-based
// violations. No service area at the point is an answer in itself, often a
// private well. Only when the map can't be reached does the section fall
// back to EPA's county records, and then it says the system is a guess.
const SDWIS_BASE = 'https://data.epa.gov/dmapservice';
const SERVICE_AREAS_URL = 'https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Water_System_Boundaries/FeatureServer/0/query';

// EPA: private wells aren't regulated federally or by most states; test one
// every year for coliform bacteria, nitrates, dissolved solids and pH.
const NO_SERVICE_AREA_REASON = "No public water system serves this address on EPA's service-area map. "
  + 'If your home has a private well, no federal rule and few state rules cover its water, so EPA '
  + 'advises testing it every year for bacteria, nitrates, dissolved solids and pH.';

// The service area that contains the point, or null when none does. Areas
// overlap (an estimated area over a recorded one, a wholesaler around the
// towns it supplies): recorded areas win, then the smallest.
async function fetchServiceArea(ll) {
  const params = new URLSearchParams({
    geometry: `${ll.lng},${ll.lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'PWSID,PWS_Name,Model_Method,Area_SqKM',
    returnGeometry: 'false',
    f: 'json',
  });
  const data = await fetchJson(`${SERVICE_AREAS_URL}?${params}`);
  // ArcGIS reports a failed query inside a 200 response.
  if (!data || data.error || !Array.isArray(data.features)) throw new Error('service area query failed');
  const areas = data.features
    .map((f) => f.attributes || {})
    .filter((a) => a.PWSID)
    .map((a) => ({
      pws_id: String(a.PWSID).trim(),
      name: String(a.PWS_Name || '').replace(/\s+/g, ' ').trim(),
      estimated: Boolean(String(a.Model_Method || '').trim()),
      area: Number(a.Area_SqKM) > 0 ? Number(a.Area_SqKM) : Infinity,
    }));
  if (!areas.length) return null;
  areas.sort((a, b) => (a.estimated - b.estimated) || (a.area - b.area));
  return areas[0];
}

// Health-based violations that began in the last 5 years.
async function recentHealthViolations(pwsid) {
  const violations = (await fetchJson(
    `${SDWIS_BASE}/sdwis.violation/pwsid/equals/${encodeURIComponent(pwsid)}` +
    '/and/is_health_based_ind/equals/Y/1:200/json',
  )) || [];
  const cutoff = Date.now() - 5 * 365 * DAY_MS;
  return violations.filter((v) => {
    const t = Date.parse(v.compl_per_begin_date || '');
    return Number.isFinite(t) && t >= cutoff;
  }).length;
}

// EPA writes system names in capitals, many inverted for sorting ("VANCOUVER
// CITY OF", "RIDGEFIELD, CITY OF"). They read in title case with the city or
// town first; acronyms (PUD, MHP, WD) keep their capitals, and a name that
// already has lower case stays as EPA wrote it.
const NAME_SMALL_WORDS = new Set(['of', 'and', 'the', 'at', 'in', 'on', 'for', 'to']);
const NAME_ACRONYMS = new Set(['pud', 'mud', 'sud', 'ud', 'mua', 'hoa', 'usa', 'us', 'afb', 'koa', 'ymca', 'wcid',
  'ii', 'iii', 'iv', 'vi', 'vii', 'viii', 'ix']);
// Vowel-less abbreviations that are words, not acronyms.
const NAME_ABBREVIATIONS = new Set(['st', 'mt', 'ft', 'pt', 'nd', 'rd', 'th', 'dr', 'ln', 'ct', 'hwy', 'blvd', 'pkwy',
  'ltd', 'twp', 'bd', 'wtr', 'svc', 'svcs', 'mgmt', 'cnty']);

function titleCaseNameWord(word, first) {
  const lower = word.toLowerCase();
  const letters = lower.replace(/[^a-z]/g, '');
  if (!letters) return word;
  if (NAME_ACRONYMS.has(letters)) return word;
  if (letters.length > 1 && !/[aeiouy]/.test(letters) && !NAME_ABBREVIATIONS.has(letters)) return word;
  if (!first && NAME_SMALL_WORDS.has(lower)) return lower;
  return lower
    .replace(/(^|[-/(])([a-z])/g, (_, before, letter) => before + letter.toUpperCase())
    .replace(/^([od])'([a-z])/i, (_, before, letter) => `${before.toUpperCase()}'${letter.toUpperCase()}`)
    .replace(/^Mc([a-z])/, (_, letter) => `Mc${letter.toUpperCase()}`);
}

function waterSystemName(raw) {
  const name = String(raw || '').trim();
  if (!name || /[a-z]/.test(name)) return name;
  const inverted = name.match(/^(.+?),?\s+(CITY|TOWN|VILLAGE|BOROUGH|TOWNSHIP|COUNTY)\s+OF\.?$/);
  const ordered = inverted ? `${inverted[2]} OF ${inverted[1]}` : name;
  return ordered.split(' ').map((word, i) => titleCaseNameWord(word, i === 0)).join(' ');
}

// Renamed on read, not on fetch, so answers cached before the rename read the
// same way.
function withWaterSystemName(payload) {
  const raw = payload.utility_name;
  const name = waterSystemName(raw);
  if (!raw || name === raw) return payload;
  return { ...payload, utility_name: name, summary: String(payload.summary || '').split(raw).join(name) };
}

// The section's data. The summary names the system and how sure the match
// is, because the apps show only the summary on most surfaces.
function waterData({ name, pwsId, count, match, estimated = false, county = null }) {
  const record = count > 0
    ? `${count} health-based violation${count === 1 ? '' : 's'} reported in the last 5 years.`
    : 'No health-based violations reported in the last 5 years.';
  let lead = `${name} serves this address.`;
  if (match === 'county') lead = `Not confirmed for this address: EPA's county records list ${name} in ${county}.`;
  else if (estimated) lead = `${name} likely serves this address (EPA estimated its service area; a water bill confirms it).`;
  return {
    utility_name: name,
    pws_id: pwsId,
    match,
    estimated_area: estimated,
    recent_health_violations: count > 0,
    violation_count: count,
    summary: `${lead} ${record}`,
  };
}

async function fetchServiceAreaWater(ll) {
  const area = await fetchServiceArea(ll);
  // Cached like any answer: the map says no public system serves the point.
  if (!area) return { match: 'none' };
  const count = await recentHealthViolations(area.pws_id);
  return waterData({ name: area.name, pwsId: area.pws_id, count, match: 'service_area', estimated: area.estimated });
}

function stripCountySuffix(name) {
  return String(name || '').replace(/\s+(county|parish|borough|census area|municipality|planning region)$/i, '').trim();
}

// The county as EPA names it (HUD's county name, except in Connecticut,
// where EPA still uses the old county the home's town belongs to), and as
// the summary shows it.
async function waterCounty(countyFips, legacy) {
  if (legacy) return { county: legacy.county_name, state: 'CT', label: `${legacy.county_name} County` };
  const fmr = await hudFmrRow(countyFips);
  return fmr ? { county: stripCountySuffix(fmr.county_name), state: fmr.state_abbr, label: fmr.county_name } : null;
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The fallback when the service-area map can't be reached: the county's
// active community systems, the one named for the home's city if there is
// one, else the largest. It can be the wrong system, and the summary says so.
async function fetchCountyWater(countyFips, homeCity, legacy = null) {
  const where = await waterCounty(countyFips, legacy);
  if (!where) return null;
  const { county, state, label } = where;

  // area_type_code is a set of codes: "CN" (county) or "CN,CT" (county and
  // city). Every active Connecticut system reads "CN,CT", so an exact "CN"
  // match found none there.
  const areas = await fetchJson(
    `${SDWIS_BASE}/sdwis.geographic_area/area_type_code/contains/CN` +
    `/and/county_served/equals/${encodeURIComponent(county)}` +
    `/and/primacy_agency_code/equals/${state}` +
    '/and/pws_type_code/equals/CWS/and/pws_activity_code/equals/A/1:300/json',
  );
  const pwsids = [...new Set((areas || []).map((a) => a.pwsid).filter(Boolean))];
  if (!pwsids.length) return null;

  // Big counties list a few hundred systems; ask for them 40 to a request.
  const batches = [];
  for (let i = 0; i < pwsids.length; i += 40) batches.push(pwsids.slice(i, i + 40));
  const systems = (await Promise.all(batches.map((ids) => fetchJson(
    `${SDWIS_BASE}/sdwis.water_system/${ids.map((id) => `pwsid/equals/${id}`).join('/or/')}/json`,
  )))).flat().filter(Boolean);
  const active = systems.filter((s) => s.pws_activity_code === 'A' && s.pws_type_code === 'CWS');
  if (!active.length) return null;

  // The city as a whole word: "ROME" names ROME WATER, not ROMEO MHP.
  const city = String(homeCity || '').trim();
  const cityWord = city ? new RegExp(`\\b${escapeRegExp(city)}\\b`, 'i') : null;
  const cityMatches = cityWord ? active.filter((s) => cityWord.test(String(s.pws_name || ''))) : [];
  const pool = cityMatches.length ? cityMatches : active;
  const system = pool.reduce((a, b) =>
    (Number(b.population_served_count) || 0) > (Number(a.population_served_count) || 0) ? b : a);

  const count = await recentHealthViolations(system.pwsid);
  return waterData({
    name: String(system.pws_name || '').replace(/\s+/g, ' ').trim(),
    pwsId: system.pwsid || null,
    count,
    match: 'county',
    county: label,
  });
}

async function composeCountyWater(home) {
  const countyFips = await homeCountyFips(home);
  const legacy = isConnecticutPlanningRegion(countyFips) ? await connecticutLegacyCounty(home) : null;
  if (!countyFips || (isConnecticutPlanningRegion(countyFips) && !legacy)) return null;
  const keyFips = legacy ? legacy.county_fips : countyFips;
  // City folded into the key: neighbors in the same city share the row. Its
  // own section id, so a slow service-area map doesn't pause this too.
  const citySlug = String(home.city || '').toLowerCase().replace(/[^a-z]/g, '') || 'any';
  return readThrough({
    cacheKey: `county:${keyFips}:${citySlug}`,
    sectionId: '_water_county',
    ttlMs: 90 * DAY_MS,
    fetch: () => fetchCountyWater(countyFips, home.city, legacy),
  });
}

async function composeDrinkingWater(home) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('drinking_water', { status: 'unavailable' })];
  try {
    let result;
    try {
      // Keyed by the exact point, hashed: two homes across a service-area
      // line must not share an answer, and the key holds no coordinates.
      const pointKey = createHash('sha256').update(`${ll.lat},${ll.lng}`).digest('hex');
      result = await readThrough({
        cacheKey: `point:${pointKey}`,
        sectionId: 'drinking_water',
        ttlMs: 90 * DAY_MS,
        fetch: () => fetchServiceAreaWater(ll),
      });
    } catch (err) {
      logger.warn('placeSections: water service areas failed, trying county records', { homeId: home.id, error: err.message });
      result = await composeCountyWater(home);
    }
    const { payload, fetchedAt, stale } = result || {};
    if (!payload || payload.match === 'none') {
      return [serializePlaceSection('drinking_water', {
        status: 'unavailable',
        unavailableReason: payload ? NO_SERVICE_AREA_REASON : 'No community water system found for your area in EPA records.',
      })];
    }
    return [serializePlaceSection('drinking_water', {
      asOf: fetchedAt,
      status: stale ? 'stale' : 'ready',
      // Only a recorded service area is a full answer; an estimated area or
      // a county guess is partial.
      coverage: payload.match === 'service_area' && !payload.estimated_area ? 'full' : 'partial',
      source: payload.match === 'service_area' ? 'EPA water service areas · EPA SDWIS' : 'EPA SDWIS county records',
      data: withWaterSystemName(payload),
    })];
  } catch (err) {
    logger.warn('placeSections: drinking_water failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('drinking_water', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// environmental_hazards — EPA ECHO facilities within 1 mile
// ════════════════════════════════════════════════════════════
const ECHO_URL = 'https://echodata.epa.gov/echo/echo_rest_services.get_facilities';
// get_qid's `qcolumns` REPLACES its default columns, so it names every
// column mapEchoFacilities reads, by id from echo_rest_services.metadata.
// ECHO calls the water/air flags NPDESFlag/AIRFlag, not CWAFlag/CAAFlag;
// the mapper also accepts the older aliases.
const ECHO_COLUMN_IDS = {
  FacName: 1, FacNAICSCodes: 17, FacLat: 19, FacLong: 20, FacSNCFlg: 36, FacQtrsWithNC: 37,
  FacComplianceStatus: 38, FacDateLastFormalAction: 57, FacPenaltyCount: 63,
  AIRFlag: 100, NPDESFlag: 101, SDWISFlag: 102, RCRAFlag: 103, TRIFlag: 104,
};
const ECHO_PROGRAM_FLAGS = [
  [['CWAFlag', 'NPDESFlag'], 'Clean Water Act'],
  [['CAAFlag'], 'Clean Air Act'],
  [['RCRAFlag'], 'Hazardous waste (RCRA)'],
  [['SDWISFlag'], 'Safe Drinking Water Act'],
];

function haversineMiles(lat1, lng1, lat2, lng2) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function echoResults(data) {
  const results = data && data.Results;
  if (!results || results.Error) {
    throw new Error((results && results.Error && results.Error.ErrorMessage) || 'ECHO error');
  }
  return results;
}

// get_qid's default columns (checked Oct 2026) carry neither FacLat nor
// FacLong, and none of TRIFlag, AIRFlag, RCRAFlag, FacPenaltyCount or
// FacDateLastFormalAction, so fetchEchoFacilities asks for them by id
// (ECHO_COLUMN_IDS). The rows are about compliance: FacSNCFlg
// (significant noncompliance), FacQtrsWithNC (quarters with violations in
// the last 3 years), FacPenaltyCount, FacComplianceStatus, TRIFlag /
// AIRFlag. Most rows near a suburban home are construction stormwater
// permits (subdivisions, grading) — regulated activity, not a hazard —
// so the card counts sites but only *leads* with violations.
function flag(v) { return String(v || '').trim().toUpperCase() === 'Y'; }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

function mapEchoFacilities(rows, lat, lng) {
  const mapped = (rows || []).map((f) => {
    const fLat = f.FacLat == null || String(f.FacLat).trim() === '' ? NaN : Number(f.FacLat);
    const fLng = f.FacLong == null || String(f.FacLong).trim() === '' ? NaN : Number(f.FacLong);
    const hasCoords = Number.isFinite(fLat) && Number.isFinite(fLng);
    const programs = ECHO_PROGRAM_FLAGS.filter(([keys]) => keys.some((k) => flag(f[k]))).map(([, label]) => label);
    if (flag(f.TRIFlag)) programs.push('Toxics Release Inventory');
    if (flag(f.AIRFlag) && !programs.includes('Clean Air Act')) programs.push('Air program');
    // Construction stormwater permits (NAICS 23x: subdivisions, grading,
    // short plats) are the bulk of what sits near a suburban home; their
    // violations are erosion-control lapses, not emissions.
    const naics = String(f.FacNAICSCodes || '').trim();
    const construction = /^23/.test(naics) || /\b(SUBDIVISION|SHORT PLAT|PLAT|LOTS?|GRADING|PHASE \d)\b/i.test(String(f.FacName || ''));
    return {
      name: String(f.FacName || 'Regulated facility'),
      program: programs[0] || (construction ? 'Construction stormwater permit' : 'EPA-registered'),
      programs,
      construction,
      distance_mi: hasCoords ? Math.round(haversineMiles(lat, lng, fLat, fLng) * 10) / 10 : null,
      significant_noncompliance: flag(f.FacSNCFlg),
      violation_quarters_3yr: num(f.FacQtrsWithNC),
      penalties: num(f.FacPenaltyCount),
      compliance_status: f.FacComplianceStatus ? String(f.FacComplianceStatus) : null,
      toxic_release_reporter: flag(f.TRIFlag),
      last_formal_action: f.FacDateLastFormalAction || null,
    };
  });
  // Notable first: significant noncompliance, then violations, then TRI, then name.
  // Notable first — and an industrial site outranks a construction permit
  // at the same compliance level.
  mapped.sort((a, b) =>
    Number(b.significant_noncompliance) - Number(a.significant_noncompliance)
    || Number(a.construction) - Number(b.construction)
    || b.violation_quarters_3yr - a.violation_quarters_3yr
    || Number(b.toxic_release_reporter) - Number(a.toxic_release_reporter)
    || a.name.localeCompare(b.name));
  return mapped;
}

// Two-step ECHO flow: get_facilities answers the COUNT + a QueryID;
// the facility ROWS come from get_qid against that query. ECHO's edge
// is flaky (some requests land on throttling nodes), so a count>0 with
// no resolvable rows THROWS rather than caching a half-payload — the
// envelope serves stale/error and a later request completes the pair.
async function fetchEchoFacilities(lat, lng) {
  const url = `${ECHO_URL}?output=JSON&p_lat=${lat}&p_long=${lng}&p_radius=1&responseset=20`;
  const { response } = await readResponse({
    provider: 'EPA_ECHO', url, maxAgeMs: 90 * DAY_MS,
    isUsable: (data) => hasData(data?.rows),
    fetch: async () => {
      const searchResponse = await fetchJson(url);
      const search = echoResults(searchResponse);
      const count = Number(search.QueryRows) || 0;
      let rows = Array.isArray(search.Facilities) ? search.Facilities : [];
      let pageResponse = null;
      if (count > 0 && rows.length === 0 && search.QueryID) {
        pageResponse = await fetchJson(
          `https://echodata.epa.gov/echo/echo_rest_services.get_qid?output=JSON&qid=${encodeURIComponent(search.QueryID)}&pageno=1`
            + `&qcolumns=${Object.values(ECHO_COLUMN_IDS).join(',')}`,
        );
        const page = echoResults(pageResponse);
        rows = Array.isArray(page.Facilities) ? page.Facilities : [];
      }
      if (count > 0 && rows.length === 0) throw new Error('ECHO returned a count but no facility rows');
      return { searchResponse, pageResponse, rows, count };
    },
  });
  const rows = response?.rows || [];
  const count = response?.count || 0;

  const all = mapEchoFacilities(rows, lat, lng);
  const snc = all.filter((f) => f.significant_noncompliance).length;
  const sncIndustrial = all.filter((f) => f.significant_noncompliance && !f.construction).length;
  const violators = all.filter((f) => f.violation_quarters_3yr > 0).length;
  const tri = all.filter((f) => f.toxic_release_reporter).length;
  const parts = [];
  if (snc) parts.push(`${snc} in significant noncompliance`);
  if (violators) parts.push(`${violators} with a violation in the last 3 years`);
  if (tri) parts.push(`${tri} reporting toxic releases`);
  return {
    facilities_within_mile: count,
    radius_mi: 1,
    // The top five, notable first — never the whole registry.
    facilities: all.slice(0, 5),
    notable: { significant_noncompliance: snc, significant_noncompliance_industrial: sncIndustrial, violations_3yr: violators, toxic_release_reporters: tri },
    summary: count === 0
      ? 'No EPA-registered sites within a mile.'
      : `${count} EPA-registered site${count === 1 ? '' : 's'} within a mile${parts.length ? ` — ${parts.join(', ')}` : ' — permits and inspections, no violations on record'}.`,
    disclaimer: 'EPA registration means regulated activity (a permit, an inspection), not contamination or danger.',
  };
}

async function composeEnvironmentalHazards(home) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('environmental_hazards', { status: 'unavailable' })];
  try {
    const gh6 = encodeGeohash(ll.lat, ll.lng, 6);
    const { payload, fetchedAt, stale } = await readThrough({
      // v2: rows cached before the facility rows carried coordinates have no
      // distances (and no TRI or program flags). A new key refetches them
      // instead of serving them for up to 90 days; the janitor deletes the
      // old geo:<gh6> rows 30 days after they expire.
      cacheKey: `geo:v2:${gh6}`,
      sectionId: 'environmental_hazards',
      ttlMs: 90 * DAY_MS,
      fetch: () => fetchEchoFacilities(ll.lat, ll.lng),
    });
    if (!payload) return [serializePlaceSection('environmental_hazards', { status: 'unavailable' })];
    return [serializePlaceSection('environmental_hazards', {
      asOf: fetchedAt,
      status: stale ? 'stale' : 'ready',
      data: payload,
    })];
  } catch (err) {
    logger.warn('placeSections: environmental_hazards failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('environmental_hazards', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// civic_districts — Census geocoder, layers=all (keyless)
// ════════════════════════════════════════════════════════════
// The geocoder returns every elected geography for a point. The
// contract's `representatives` arrives via a companion source later
// (§11.4) and ships empty here — the client renders districts alone.

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

// Geography-key prefixes vary by vintage ("119th Congressional
// Districts", "2024 State Legislative Districts - Upper") — match by
// suffix pattern, not exact key. Returns the display list PLUS the raw
// district codes the representative lookups key on.
const DC_STATE_FIPS = '11';

function districtsFromGeographies(geo) {
  const find = (re) => {
    const key = Object.keys(geo).find((k) => re.test(k));
    const rows = key && geo[key];
    return rows && rows.length ? rows[0] : null;
  };

  const out = [];
  const codes = { cd: null, sldu: null, sldl: null };
  const state = find(/^States$/);
  const stateName = (state && state.NAME) || null;

  const cd = find(/Congressional Districts$/);
  if (cd && cd.NAME) {
    const num = Number(String(cd.BASENAME || '').replace(/\D/g, ''));
    const atLarge = !Number.isFinite(num) || num === 0 || num >= 98;
    codes.cd = atLarge ? 0 : num;
    out.push({
      level: 'federal',
      office_label: 'U.S. House',
      name: stateName
        ? (atLarge ? `${stateName} At-Large District` : `${stateName}'s ${ordinal(num)} District`)
        : cd.NAME,
    });
  }
  const sldu = find(/State Legislative Districts - Upper/);
  if (sldu && sldu.NAME && String((state && state.STATE) || '') === DC_STATE_FIPS) {
    // Washington, D.C. has no state legislature: this Census layer holds its council wards.
    out.push({ level: 'city', office_label: 'Council ward', name: sldu.NAME });
  } else if (sldu && sldu.NAME) {
    codes.sldu = String(sldu.BASENAME || '').trim() || null;
    out.push({ level: 'state', office_label: 'State Senate', name: sldu.NAME });
  }
  const sldl = find(/State Legislative Districts - Lower/);
  if (sldl && sldl.NAME) {
    codes.sldl = String(sldl.BASENAME || '').trim() || null;
    out.push({ level: 'state', office_label: 'State House', name: sldl.NAME });
  }
  const county = find(/^Counties$/);
  // Connecticut's county-equivalents are planning regions (LSAD PL), not governments.
  if (county && county.NAME) out.push({ level: 'county', office_label: county.LSADC === 'PL' ? 'Planning region' : 'County', name: county.NAME });
  const place = find(/^Incorporated Places$/);
  if (place && place.NAME) {
    out.push({ level: 'city', office_label: 'City', name: place.NAME.replace(/\s+(city|town|village|borough)$/i, '') });
  }
  // New England towns and many townships are governments too: Census county
  // subdivisions with an active government (FUNCSTAT A), keyed state + COUSUB.
  const town = find(/^County Subdivisions$/);
  const townGeoid = town && town.FUNCSTAT === 'A' && /^\d{2}$/.test(String(town.STATE || '')) && /^\d{5}$/.test(String(town.COUSUB || ''))
    ? `${town.STATE}${town.COUSUB}`
    : null;
  // The county, town and city governments by Census code, for their official sites.
  codes.local = [
    county && county.GEOID && county.NAME ? { level: 'county', geoid: String(county.GEOID), name: ballotGovernments.placeName(county.NAME) } : null,
    townGeoid && town.NAME ? { level: 'town', geoid: townGeoid, name: ballotGovernments.placeName(town.NAME) } : null,
    place && place.GEOID && place.NAME ? { level: 'city', geoid: String(place.GEOID), name: ballotGovernments.placeName(place.NAME) } : null,
  ].filter(Boolean);
  codes.dc = String((state && state.STATE) || '') === DC_STATE_FIPS;
  const school = find(/Unified School Districts$/);
  if (school && school.NAME) out.push({ level: 'school', office_label: 'School district', name: school.NAME });

  return { districts: out, codes };
}

// ── Representative lookups (both keyless) ────────────────────
// Federal: the canonical unitedstates/congress-legislators dataset —
// reduced to a per-state index before caching (the raw file is 1.4 MB;
// the index is a few hundred KB across all states). 7-day budget.
async function fetchCongressIndex() {
  const { payload } = await readThrough({
    cacheKey: 'us:congress',
    sectionId: '_congress_legislators',
    ttlMs: 7 * DAY_MS,
    fetch: async () => {
      const members = await fetchJson(
        'https://unitedstates.github.io/congress-legislators/legislators-current.json',
      );
      if (!Array.isArray(members) || !members.length) return null;
      const byState = {};
      for (const m of members) {
        const t = m.terms && m.terms[m.terms.length - 1];
        if (!t || !t.state) continue;
        const entry = {
          name: (m.name && (m.name.official_full || `${m.name.first} ${m.name.last}`)) || 'Member of Congress',
          party: t.party || null,
          phone: t.phone || null,
          website: t.url || null,
        };
        const s = (byState[t.state] = byState[t.state] || { sens: [], reps: {} });
        if (t.type === 'sen') s.sens.push(entry);
        else if (t.type === 'rep') s.reps[String(t.district ?? 0)] = entry;
      }
      return byState;
    },
  });
  return payload || null;
}

// State: OpenStates' published "current people" CSVs (keyless; the API
// itself is key-gated). Minimal RFC-4180 parse — fields are quoted and
// may contain commas/newlines.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

async function fetchStateLegislators(stateAbbr) {
  const st = String(stateAbbr || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(st)) return null;
  const { payload } = await readThrough({
    cacheKey: `state:${st}`,
    sectionId: '_state_legislators',
    ttlMs: 7 * DAY_MS,
    fetch: async () => {
      const res = await fetch(`https://data.openstates.org/people/current/${st}.csv`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = parseCsv(await res.text());
      if (rows.length < 2) return null;
      const header = rows[0];
      const col = (name) => header.indexOf(name);
      const [iName, iParty, iDistrict, iChamber, iEmail, iVoice, iLinks] = [
        col('name'), col('current_party'), col('current_district'), col('current_chamber'),
        col('email'), col('capitol_voice'), col('links'),
      ];
      const people = rows.slice(1).map((r) => ({
        name: r[iName] || '',
        party: r[iParty] || null,
        district: String(r[iDistrict] || '').trim(),
        chamber: r[iChamber] || '',
        email: r[iEmail] || null,
        phone: r[iVoice] || null,
        website: (r[iLinks] || '').split(';')[0] || null,
      })).filter((p) => p.name && p.district);
      return { people };
    },
  });
  return (payload && payload.people) || null;
}

// Trim leading zeros so the geocoder's "017" matches OpenStates' "17".
function districtEq(a, b) {
  const norm = (v) => String(v || '').trim().replace(/^0+(?=\d)/, '').toLowerCase();
  return norm(a) !== '' && norm(a) === norm(b);
}

async function lookupRepresentatives(stateAbbr, codes) {
  const reps = [];
  // Both sources are read together, and one's failure never hides the other's results.
  const [federal, state] = await Promise.allSettled([
    fetchCongressIndex(),
    codes.sldu || codes.sldl ? fetchStateLegislators(stateAbbr) : null,
  ]);
  if (federal.status === 'fulfilled') {
    const congress = federal.value;
    const st = congress && congress[String(stateAbbr || '').toUpperCase()];
    if (st) {
      const house = codes.cd != null ? st.reps[String(codes.cd)] : null;
      if (house) reps.push({ ...house, office: 'U.S. Representative', level: 'federal', email: null });
      for (const sen of st.sens) reps.push({ ...sen, office: 'U.S. Senator', level: 'federal', email: null });
    }
  } else {
    logger.warn('placeSections: congress lookup failed', { error: federal.reason.message });
  }
  if (state.status === 'fulfilled') {
    for (const p of state.value || []) {
      if (p.chamber === 'upper' && districtEq(p.district, codes.sldu)) {
        reps.push({ name: p.name, party: p.party, phone: p.phone, email: p.email, website: p.website, office: 'State Senator', level: 'state' });
      } else if (p.chamber === 'lower' && districtEq(p.district, codes.sldl)) {
        reps.push({ name: p.name, party: p.party, phone: p.phone, email: p.email, website: p.website, office: 'State Representative', level: 'state' });
      }
    }
  } else {
    logger.warn('placeSections: state legislators lookup failed', { stateAbbr, error: state.reason.message });
  }
  return reps;
}

// Ballot P0 (plan §11 item 7): for a request that opted in to Ballot
// (`ballot`: the client sent `ballot=1` AND `ballot_p0` is on for the user,
// decided once by the route), the Civic page's "Your governments" row opens
// the governments view all year, not only while an election card is up. Any
// failure just leaves the row out.
async function composeCivicGovernments(home) {
  try {
    return await ballotSummary.civicGovernmentsForHome(home);
  } catch (err) {
    logger.warn('placeSections: civic governments failed', { homeId: home.id, error: err.message });
    return null;
  }
}

// Pantopus has no national source for city and county officials, so the Civic
// page links to each local government's own site instead of naming people:
// the official websites in data/localGovernments.json (Census Government Units
// listing and Wikidata, each opened and kept only when it is the government's
// own live site), by the county, town and place the point sits in.
// Washington, D.C. is one government, named as such.
const LOCAL_GOVERNMENT_TABLES = {
  county: LOCAL_GOVERNMENTS.counties,
  town: LOCAL_GOVERNMENTS.towns,
  city: LOCAL_GOVERNMENTS.places,
};

function localGovernmentLinks(codes) {
  if (!codes || !Array.isArray(codes.local)) return [];
  const out = [];
  for (const item of codes.local) {
    const table = item && Object.hasOwn(LOCAL_GOVERNMENT_TABLES, item.level) ? LOCAL_GOVERNMENT_TABLES[item.level] : null;
    const url = table && Object.hasOwn(table, String(item.geoid)) ? table[item.geoid] : null;
    if (typeof url !== 'string' || out.some((g) => g.url === url)) continue;
    let host;
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { continue; }
    out.push({ level: item.level, name: codes.dc ? 'District of Columbia' : item.name, url, host });
  }
  return out;
}

// Rows cached before the codes carried the local governments would show no
// links until their 90-day refresh. Serve such a row as it is and add the
// codes in the background (one geocoder call), so the next load has them.
const upgradingLocalCodes = new Set();

function upgradeLocalCodes(cacheKey, payload, fetchedAt, ll) {
  if (upgradingLocalCodes.has(cacheKey)) return;
  upgradingLocalCodes.add(cacheKey);
  ballotGovernments.sharedGeographies(ll.lat, ll.lng)
    .then((geo) => {
      if (!geo) return null;
      const { codes } = districtsFromGeographies(geo);
      // The row keeps its own fetched_at, so it expires when it would have.
      return writeRow(cacheKey, 'civic_districts', { ...payload, codes: { ...payload.codes, local: codes.local, dc: codes.dc } },
        90 * DAY_MS, fetchedAt || new Date().toISOString());
    })
    .catch((err) => logger.warn('placeSections: civic local codes upgrade failed', { error: err.message }))
    .finally(() => upgradingLocalCodes.delete(cacheKey));
}

async function composeCivicDistricts(home, { ballot = false } = {}) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('civic_districts', { status: 'unavailable' })];
  // District boundaries can cross a street or building. Every caller, including
  // previews and residency claims, uses the same point cache in every state.
  // Ballot opt-in controls only the additional governments presentation.
  const showGovernments = Boolean(ballot) && ballotReference.isSupportedState(home.state);
  const governmentsPromise = showGovernments ? composeCivicGovernments(home) : Promise.resolve(null);
  const cacheKey = ballotGovernments.pointCacheKey(ll.lat, ll.lng);
  try {
    const { payload, fetchedAt, stale } = await readThrough({
      cacheKey,
      sectionId: 'civic_districts',
      ttlMs: 90 * DAY_MS,
      fetch: async () => {
        const geo = await ballotGovernments.sharedGeographies(ll.lat, ll.lng);
        // Null is a geocoder that couldn't answer, not a point without districts: an older copy serves, else a retry.
        if (!geo) throw new Error('the boundary lookup did not answer');
        const { districts, codes } = districtsFromGeographies(geo);
        if (!districts.length) return null;
        return { districts, codes };
      },
    });
    if (!payload) return [serializePlaceSection('civic_districts', { status: 'unavailable' })];

    // Names/contacts resolve OUTSIDE the 90-day district cache so a seat
    // change surfaces on the rep sources' own 7-day cadence. (Both lookups
    // are keyless and individually cached; city/county officials have no
    // national source — the list is honestly partial.) Rows cached before
    // codes existed carry their old reps until the geo cache expires.
    const [representatives, governments] = await Promise.all([
      payload.codes
        ? lookupRepresentatives(home.state, payload.codes)
        : Promise.resolve(payload.representatives || []),
      governmentsPromise,
    ]);
    const localGovernments = localGovernmentLinks(payload.codes);
    if (payload.codes && !Array.isArray(payload.codes.local)) upgradeLocalCodes(cacheKey, payload, fetchedAt, ll);
    // Ballot opt-in: who runs this state's elections, for the Civic page's
    // Election block when Pantopus has no next date (reference data only).
    const electionOffice = ballot ? ballotSummary.electionOfficeFor(home.state) : null;

    return [serializePlaceSection('civic_districts', {
      asOf: fetchedAt,
      status: stale ? 'stale' : 'ready',
      source: 'U.S. Census Bureau · unitedstates/congress-legislators · OpenStates',
      // Federal and state legislators only: city and county officials are
      // never included (no national source), so the list is always partial.
      coverage: 'partial',
      data: {
        districts: payload.districts,
        representatives,
        local_governments: localGovernments,
        ...(governments ? { governments } : {}),
        ...(electionOffice ? { election_office: electionOffice } : {}),
      },
    })];
  } catch (err) {
    logger.warn('placeSections: civic_districts failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('civic_districts', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// civic_election — Google Civic Information API (key-gated)
// ════════════════════════════════════════════════════════════
// Seasonal by design: off-season (or with no key / no upcoming election
// for the home's state) the section is `unavailable` while districts
// stay ready. Enable the "Google Civic Information API" on the existing
// Google Cloud project and set GOOGLE_CIVIC_API_KEY to light this up.
const STATE_NAMES = {
  AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california', CO: 'colorado',
  CT: 'connecticut', DE: 'delaware', DC: 'district of columbia', FL: 'florida', GA: 'georgia',
  HI: 'hawaii', ID: 'idaho', IL: 'illinois', IN: 'indiana', IA: 'iowa', KS: 'kansas', KY: 'kentucky',
  LA: 'louisiana', ME: 'maine', MD: 'maryland', MA: 'massachusetts', MI: 'michigan', MN: 'minnesota',
  MS: 'mississippi', MO: 'missouri', MT: 'montana', NE: 'nebraska', NV: 'nevada', NH: 'new hampshire',
  NJ: 'new jersey', NM: 'new mexico', NY: 'new york', NC: 'north carolina', ND: 'north dakota',
  OH: 'ohio', OK: 'oklahoma', OR: 'oregon', PA: 'pennsylvania', RI: 'rhode island', SC: 'south carolina',
  SD: 'south dakota', TN: 'tennessee', TX: 'texas', UT: 'utah', VT: 'vermont', VA: 'virginia',
  WA: 'washington', WV: 'west virginia', WI: 'wisconsin', WY: 'wyoming',
};

function electionMatchesState(election, stateAbbr) {
  const ocd = String(election.ocdDivisionId || '');
  if (ocd === 'ocd-division/country:us') return true; // national
  const code = String(stateAbbr || '').toUpperCase();
  const name = STATE_NAMES[code];
  // Washington, D.C.'s division is district:dc, not state:dc.
  const division = code === 'DC' ? 'district:dc' : `state:${code.toLowerCase()}`;
  return Boolean(name && ocd.includes(division));
}

// The election section from a Ballot summary (ballot/summary.js): the "Your
// ballot" card fields beside the pre-Ballot contract they extend.
function ballotElectionSection(data) {
  return serializePlaceSection('civic_election', {
    asOf: data.checked_at ? `${data.checked_at}T00:00:00.000Z` : null,
    status: 'ready',
    source: data.source_line,
    coverage: data.coverage === 'supported' ? 'full' : 'partial',
    data,
  });
}

// Ballot P0 (docs/ballot-implementation-plan-2026-09-24.md §5.2): for a
// request that opted in to Ballot (see composeCivicGovernments) the section
// gains the "Your ballot" card fields from person-checked reference data.
// Not opted in, or no election in the card's window: the pre-Ballot behavior
// below, unchanged.
async function composeBallotElection(home, ballot, deadline) {
  if (!ballot) return null;
  try {
    const data = await ballotSummary.summaryForHome(home, { deadline });
    if (!data) return null;
    return [ballotElectionSection(data)];
  } catch (err) {
    logger.warn('placeSections: ballot summary failed', { homeId: home.id, error: err.message });
    return null;
  }
}

// The "Your ballot" card from the checked reference data alone, with no
// boundary lookup, live count, database or network read: what a Place shows
// when its civic_election section runs out of time, so the card (and "This
// season" with it) doesn't disappear. Null where no card applies.
function composeCivicElectionFromReference(home) {
  try {
    const data = ballotSummary.summaryFromReference(home);
    return data ? [ballotElectionSection(data)] : null;
  } catch (err) {
    logger.warn('placeSections: ballot card from reference data failed', { homeId: home && home.id, error: err.message });
    return null;
  }
}

// `budgetMs`: the section's time budget on a Place, which the card's live
// count must not run past (see ballot/summary.js withLiveResults).
async function composeCivicElection(home, { ballot = false, budgetMs = null } = {}) {
  const deadline = budgetMs > 0 ? Date.now() + budgetMs : null;
  const ballotSection = await composeBallotElection(home, ballot, deadline);
  if (ballotSection) return ballotSection;
  const apiKey = process.env.GOOGLE_CIVIC_API_KEY;
  if (!apiKey) {
    return [serializePlaceSection('civic_election', {
      status: 'unavailable',
      unavailableReason: 'Pantopus doesn’t have your next election date yet.',
    })];
  }
  try {
    const { payload, fetchedAt, stale } = await readThrough({
      cacheKey: `state:${String(home.state || 'us').toLowerCase()}`,
      sectionId: 'civic_election',
      ttlMs: DAY_MS,
      fetch: async () => {
        const data = await fetchJson(
          `https://civicinfo.googleapis.com/civicinfo/v2/elections?key=${apiKey}`,
        );
        const now = Date.now();
        const upcoming = (data.elections || [])
          .filter((e) => e.id !== '2000') // Google's VIP Test Election
          .filter((e) => Date.parse(e.electionDay) >= now - DAY_MS)
          .filter((e) => electionMatchesState(e, home.state))
          .sort((a, b) => Date.parse(a.electionDay) - Date.parse(b.electionDay));
        // An answer too, and kept for the day like any other.
        if (!upcoming.length) return { none: true };
        const next = upcoming[0];
        return { name: next.name, date: next.electionDay };
      },
    });
    if (!payload || payload.none) {
      return [serializePlaceSection('civic_election', {
        status: 'unavailable',
        unavailableReason: 'Pantopus doesn’t have your next election date yet.',
      })];
    }
    // Counted from the day it is at the home: from UTC's, the evening before read as election day.
    const daysUntil = Math.max(0, Math.round((Date.parse(payload.date) - Date.parse(localDate(resolveHomeTimezone(home)))) / DAY_MS));
    return [serializePlaceSection('civic_election', {
      asOf: fetchedAt,
      status: stale ? 'stale' : 'ready',
      data: {
        name: payload.name,
        date: payload.date,
        days_until: daysUntil,
        polling_place: null, // voterInfoQuery lands with the ballot wave
        ballot: [],
      },
    })];
  } catch (err) {
    logger.warn('placeSections: civic_election failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('civic_election', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// seismic — USGS seismic design values (ASCE 7-22, keyless)
// ════════════════════════════════════════════════════════════
// Returns the point's Seismic Design Category (A lowest demand → E
// highest) straight from the USGS design-maps service — engineering
// demand for this location, not an earthquake prediction.
const SDC_PHRASES = {
  A: 'very low expected shaking demand',
  B: 'low expected shaking demand',
  C: 'moderate expected shaking demand',
  D: 'high expected shaking demand',
  E: 'very high expected shaking demand (near a major fault)',
};

async function composeSeismic(home) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('seismic', { status: 'unavailable' })];
  try {
    const gh5 = encodeGeohash(ll.lat, ll.lng, 5);
    const { payload, fetchedAt, stale } = await readThrough({
      cacheKey: `geo:${gh5}`,
      sectionId: 'seismic',
      reuseStored: true,
      ttlMs: 180 * DAY_MS, // hazard model updates on a multi-year cycle
      fetch: async () => {
        // Call the current endpoint directly: the old ws/designmaps/asce7-22.json
        // path 301s through plain http://, which would expose the point for one hop.
        const data = await fetchJson(
          'https://earthquake.usgs.gov/ws/building-codes/asce7-22/calculate' +
          `?latitude=${ll.lat}&longitude=${ll.lng}&riskCategory=II&siteClass=Default&title=pantopus`,
        );
        const d = data && data.response && data.response.data;
        const sdc = d && String(d.sdc || '').toUpperCase();
        if (!sdc || !SDC_PHRASES[sdc]) return null;
        return { design_category: sdc, sds: Number.isFinite(Number(d.sds)) ? Number(d.sds) : null };
      },
    });
    if (!payload) {
      return [serializePlaceSection('seismic', {
        status: 'unavailable',
        unavailableReason: 'No seismic design data for this point.',
      })];
    }
    return [serializePlaceSection('seismic', {
      asOf: fetchedAt,
      status: stale ? 'stale' : 'ready',
      data: {
        design_category: payload.design_category,
        sds: payload.sds,
        summary: `Seismic design category ${payload.design_category} — ${SDC_PHRASES[payload.design_category]}.`,
        disclaimer: 'Engineering demand for new construction at this point (ASCE 7-22) — not an earthquake forecast.',
      },
    })];
  } catch (err) {
    logger.warn('placeSections: seismic failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('seismic', { status: 'error' })];
  }
}

// ════════════════════════════════════════════════════════════
// wildfire — USFS Wildfire Hazard Potential (2023, keyless)
// ════════════════════════════════════════════════════════════
// One pixel identify against the classified WHP raster. Classes 1–5
// run very low → very high; 6 is non-burnable (developed/agriculture)
// and 7 is water — both render as "not classified as burnable".
const WHP_URL =
  'https://imagery.geoplatform.gov/iipp/rest/services/Fire_Aviation/USFS_EDW_RMRS_WildfireHazardPotentialClassified/ImageServer/identify';
const WHP_LABELS = { 1: 'Very low', 2: 'Low', 3: 'Moderate', 4: 'High', 5: 'Very high' };

// One raster pixel for a point. null when the service has no data there.
async function whpClassAt(lat, lng) {
  const geometry = JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } });
  const params = new URLSearchParams({ geometry, geometryType: 'esriGeometryPoint', returnGeometry: 'false', f: 'json' });
  const data = await fetchJson(`${WHP_URL}?${params}`);
  // ArcGIS reports its own failures inside a 200.
  if (data && data.error) throw new Error(`ArcGIS error ${data.error.code ?? ''}`.trim());
  const raw = data && data.value;
  if (raw == null || raw === 'NoData') return null;
  const cls = Number(raw);
  return Number.isFinite(cls) ? cls : null;
}

// ~400 m: eight compass points around the home. The aha audit on Camas
// found the house pixel is always "developed" (class 6) while the land a
// quarter mile out is what actually burns — the reading a resident wants.
// All eight must answer: the reading is kept for good, and a part of it can
// only understate the hazard.
const WHP_BUFFER_DEG = 0.0036;
async function whpClassNearby(lat, lng) {
  const dl = WHP_BUFFER_DEG / Math.cos((lat * Math.PI) / 180);
  const offsets = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const samples = await Promise.all(offsets.map(([a, b]) => whpClassAt(lat + a * WHP_BUFFER_DEG, lng + b * dl)));
  const burnable = samples.filter((c) => c != null && c >= 1 && c <= 5);
  return burnable.length ? Math.max(...burnable) : null;
}

async function composeWildfire(home) {
  const ll = homeLatLng(home);
  if (!ll) return [serializePlaceSection('wildfire', { status: 'unavailable' })];
  try {
    const gh6 = encodeGeohash(ll.lat, ll.lng, 6);
    const { payload, fetchedAt, stale } = await readThrough({
      // v2 since December 24: rows before it may hold a partial reading of the land around.
      cacheKey: `geo:v2:${gh6}`,
      sectionId: 'wildfire',
      reuseStored: true,
      ttlMs: 180 * DAY_MS, // WHP is a vintage raster (2023)
      fetch: async () => {
        const cls = await whpClassAt(ll.lat, ll.lng);
        if (cls == null) return null;
        const atHome = cls >= 1 && cls <= 5;
        // Developed / water at the house: read the burnable land around it.
        const nearby = atHome ? null : await whpClassNearby(ll.lat, ll.lng);
        return { class: cls, nearby_class: nearby };
      },
    });
    if (!payload) {
      return [serializePlaceSection('wildfire', {
        status: 'unavailable',
        unavailableReason: 'No wildfire hazard data for this point.',
      })];
    }
    const cls = payload.class;
    const burnable = cls >= 1 && cls <= 5;
    const nearby = payload.nearby_class != null && payload.nearby_class >= 1 && payload.nearby_class <= 5 ? payload.nearby_class : null;
    const effective = burnable ? cls : nearby;
    return [serializePlaceSection('wildfire', {
      asOf: fetchedAt,
      status: stale ? 'stale' : 'ready',
      data: {
        hazard_class: effective,
        hazard_label: effective != null ? WHP_LABELS[effective] : 'Not classified as burnable',
        burnable: effective != null,
        // Where the reading comes from: the point itself, or the land a
        // quarter mile around a developed lot.
        scope: burnable ? 'point' : nearby != null ? 'nearby' : 'none',
        summary: burnable
          ? `${WHP_LABELS[cls]} wildfire hazard potential for the vegetation around this point.`
          : nearby != null
            ? `This lot is developed; the burnable land within a quarter mile carries ${WHP_LABELS[nearby].toLowerCase()} wildfire hazard potential.`
            : 'This point and the land around it are classed as non-burnable (developed or water).',
        disclaimer: 'USFS Wildfire Hazard Potential (2023) — landscape fuel conditions, not a prediction for this home.',
      },
    })];
  } catch (err) {
    logger.warn('placeSections: wildfire failed', { homeId: home.id, error: err.message });
    return [serializePlaceSection('wildfire', { status: 'error' })];
  }
}

module.exports = {
  composeSunriseSunset,
  composeHeatCold,
  composeLeadRadon,
  composeRentBand,
  composeDrinkingWater,
  composeEnvironmentalHazards,
  composeCivicDistricts,
  composeCivicElection,
  composeCivicElectionFromReference,
  // The preview's election row for a point (placePreviewService).
  ballotElectionSection,
  composeSeismic,
  composeWildfire,
  // The anonymous preview leads with a dollar figure and needs the raw
  // HUD row for a county it has geocoded, without a Home row.
  hudFmrRow,
  // The address calendar's county rules (Home has no county column).
  homeCountyFips,
  // OpenFEMA still files Connecticut flood policies under the old counties.
  connecticutLegacyCounty,
  // The preview's and Scout's flood-premium benchmark, Connecticut included.
  nfipBenchmarkAt,
  // Exported for testing.
  parseCsv,
  districtEq,
  leadRiskForYear,
  haversineMiles,
  stripCountySuffix,
  districtsFromGeographies,
  ordinal,
};
