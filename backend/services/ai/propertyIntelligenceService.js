/**
 * Property Intelligence Service
 *
 * Fetches and caches rich property data (home value, characteristics,
 * neighborhood stats) from the ATTOM API for the cold-start Pulse.
 *
 * Database-first storage:
 * - ExternalFeedCache: full responses shared by endpoint + request, retained
 *   independently of freshness (property facts do not expire), and ATTOM's
 *   "no record" answers, remembered for NO_RECORD_TTL_MS
 * - PropertyIntelligenceCache: normalized PropertyProfile objects
 * - AttomPropertyCache: exact raw ATTOM endpoint responses per home
 *
 * Screens never wait for ATTOM: they answer from the database, and anything
 * missing or out of date is looked up in the background (lookupHome,
 * lookupAddress). A refresh only replaces a response with a newer one: when
 * ATTOM answers nothing or fails, the last copy stays.
 *
 * Environment variables:
 *   ATTOM_API_KEY — ATTOM Data Solutions API key (optional)
 */
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { readCappedJson, readCappedText } = require('../../utils/cappedBody');
const { houseFromAttomProperty, houseFromRecord } = require('../place/houseShape');
const placeSectionCache = require('../placeSectionCache');
const { readResponse, hasData, NO_RESULT } = require('../external/cacheHelper');
const syncChanged = require('../syncChangedService');
const propertyRecordsConfig = require('../../config/propertyRecords');
const propertyRecords = require('../propertyRecords');
const homeRecords = require('../propertyRecords/homeRecord');
const valueEstimate = require('../propertyRecords/valueEstimate');
const similarHomes = require('../propertyRecords/similarHomes');
const { changeNicheData } = require('../homeNicheData');
const householdFacts = require('../householdFacts');
const { pickAttomRooms, pickAttomSummaryLot } = require('./attomFacts');
const { GeoCache } = require('../../utils/geoCache');
const { isDeepStrictEqual } = require('node:util');

const ATTOM_BASE = 'https://api.gateway.attomdata.com/propertyapi/v1.0.0';
const ATTOM_RAW_CACHE_TABLE = 'AttomPropertyCache';
const ATTOM_ENDPOINTS = {
  property_detail: '/property/detail',
  attomavm_detail: '/attomavm/detail',
  salestrend_snapshot: '/salestrend/snapshot',
};
const CACHE_TTL_DAYS = 30;
const FETCH_TIMEOUT_MS = 10000;
// One property's detail, AVM or ZIP trend is tens of KB.
const MAX_BODY_BYTES = 4 * 1024 * 1024;
// ATTOM's "no record" is remembered as long as a value estimate is reused, so
// an address it doesn't know isn't asked about (and billed) on every visit.
const NO_RECORD_TTL_MS = CACHE_TTL_DAYS * 24 * 60 * 60 * 1000;
// A lookup that failed (ATTOM down or past its timeout) is tried again on a
// later visit, at most this often.
const RETRY_AFTER_FAILURE_MS = 60 * 1000;
// What a screen's lookup asks of the shared copy: keep the last response when
// ATTOM answers nothing or fails, remember "no record", and while another
// server asks the same thing, wait for its answer (a little past the timeout).
const SCREEN_LOOKUP = {
  allowStale: true,
  rememberEmptyMs: NO_RECORD_TTL_MS,
  shareFlightMs: FETCH_TIMEOUT_MS + 2000,
};
const PROFILE_KEYS = ['property_detail', 'attomavm_detail', 'salestrend_snapshot'];

// ── ATTOM API helpers ──────────────────────────────────────────────────────

function buildAttomAddressLine1(home) {
  // Home.address is often a fully-formatted geocoder string
  // ("4080 NE Tacoma Ct, Camas, Washington 98607, United States");
  // ATTOM's address1 must be the STREET LINE ONLY or matching fails
  // with SuccessWithoutResult — take the segment before the first
  // comma (a plain street line passes through unchanged).
  const street = String(home?.address || '').split(',')[0].trim();
  const line1 = [street, home?.address2]
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' ')
    .trim();
  return line1 || home?.address || '';
}

// Validate the record array, not the non-empty status envelope.
function hasAttomData(endpoint, response) {
  const records = endpoint === ATTOM_ENDPOINTS.salestrend_snapshot ? response?.salesTrend : response?.property;
  return Array.isArray(records) && records.some((record) => record && typeof record === 'object'
    && hasData(endpoint === ATTOM_ENDPOINTS.attomavm_detail ? record.avm : record));
}

function attomCacheRequest(endpoint, params) {
  // Match case/whitespace variants without collapsing apartments or addresses.
  const canonical = Object.fromEntries(Object.entries(params).map(([key, value]) =>
    [key, String(value).trim().replace(/\s+/g, ' ').toUpperCase()]));
  return {
    provider: 'ATTOM',
    url: `${ATTOM_BASE}${endpoint}?${new URLSearchParams(canonical)}`,
    maxAgeMs: endpoint === ATTOM_ENDPOINTS.property_detail ? Infinity : CACHE_TTL_DAYS * 86400000,
    isUsable: (response) => hasAttomData(endpoint, response),
  };
}

// The operator prefill uses exactly the same identity and data validation as
// interactive requests, without creating Home or ownership records.
function propertyDetailCacheRequest(p) {
  const params = attomAddressParams({
    address: p.line1, address2: p.line2, city: p.city, state: p.state, zipcode: p.zip,
  });
  return {
    ...attomCacheRequest(ATTOM_ENDPOINTS.property_detail, params),
    requestUrl: `${ATTOM_BASE}${ATTOM_ENDPOINTS.property_detail}?${new URLSearchParams(params)}`,
  };
}

async function attomRequest(endpoint, params, options = {}) {
  let noResult = false;
  const result = await readResponse({
    ...attomCacheRequest(endpoint, params),
    ...options,
    isUsable: (response) => hasAttomData(endpoint, response),
    fetch: async () => {
      const result = await fetchAttomRequest(endpoint, params, options);
      noResult = result.noResult;
      // "No record" is an answer, not a failure: callers may remember it.
      return result.noResult ? NO_RESULT : result.json;
    },
  });
  // `stale`: an older copy kept because ATTOM answered nothing newer;
  // `missing`: a database-only read found nothing.
  return { json: result.response, noResult: noResult || Boolean(result.empty), fetchedAt: result.fetchedAt,
    hit: result.hit, stale: Boolean(result.stale), missing: Boolean(result.missing), emptyAt: result.emptyAt || null };
}

async function fetchAttomRequest(endpoint, params, { timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  const apiKey = process.env.ATTOM_API_KEY;
  if (!apiKey) return { json: null, noResult: false };

  const qs = new URLSearchParams(params);
  const url = `${ATTOM_BASE}${endpoint}?${qs}`;

  // The timeout covers the whole body, not just the headers.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'error',
      headers: { apikey: apiKey, Accept: 'application/json' },
    });

    if (!res.ok) {
      const text = await readCappedText(res, MAX_BODY_BYTES, controller.signal);
      let noResult = false;
      // ATTOM says why in its own status message ("SuccessWithoutResult", a
      // parameter or entitlement error); logged so a failing endpoint can be told apart.
      let attomMsg = null;
      try {
        attomMsg = JSON.parse(text)?.status?.msg ?? null;
        noResult = res.status === 400 && attomMsg === 'SuccessWithoutResult';
      } catch (_) {
        // Not JSON: a real error.
      }
      if (noResult) {
        logger.info('ATTOM has no record', { endpoint });
      } else {
        logger.warn('ATTOM API error', { endpoint, status: res.status, attom_msg: attomMsg ? String(attomMsg).slice(0, 120) : null });
      }
      return { json: null, noResult };
    }

    const json = await readCappedJson(res, MAX_BODY_BYTES, controller.signal);

    if (process.env.ATTOM_LOG_RESPONSES === '1' && endpoint === ATTOM_ENDPOINTS.property_detail) {
      try {
        logger.info('ATTOM /property/detail response shape', {
          keys: Object.keys(json || {}),
          propertyCount: json?.property?.length || 0,
        });
      } catch (e) {
        logger.warn('ATTOM log stringify failed', { error: e.message });
      }
    }

    return { json, noResult: false };
  } catch (err) {
    if (err.name === 'AbortError') {
      logger.warn('ATTOM fetch timeout', { endpoint });
    } else {
      logger.error('ATTOM fetch error', { endpoint, error: err.message });
    }
    return { json: null, noResult: false };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Build ATTOM address query params from a Home record.
 */
function attomAddressParams(home) {
  return {
    address1: buildAttomAddressLine1(home),
    address2: `${home.city}, ${home.state} ${home.zipcode}`,
  };
}

function attomEndpointParams(home, key) {
  switch (key) {
    case 'property_detail':
    case 'attomavm_detail':
      return attomAddressParams(home);
    case 'salestrend_snapshot':
      return { geoid: `ZI${home.zipcode}` };
    default:
      return {};
  }
}

function buildHomeAddressSnapshot(home) {
  return {
    address: home?.address || null,
    address2: home?.address2 || null,
    city: home?.city || null,
    state: home?.state || null,
    zipcode: home?.zipcode || null,
  };
}

function normalizeRawPayload(rawPayload) {
  const base = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const endpoints = base.endpoints && typeof base.endpoints === 'object' ? base.endpoints : {};
  return { ...base, endpoints };
}

function getRawPayloadEntry(rawPayload, key) {
  const payload = normalizeRawPayload(rawPayload);
  const entry = payload.endpoints[key];
  return entry && typeof entry === 'object' ? entry : null;
}

function getRawPayloadResponse(rawPayload, key) {
  return getRawPayloadEntry(rawPayload, key)?.response ?? null;
}

function getRawPayloadFetchedAt(rawPayload, key) {
  return getRawPayloadEntry(rawPayload, key)?.fetched_at || null;
}

function hasUsableEndpoint(rawPayload, key) {
  const entry = getRawPayloadEntry(rawPayload, key);
  if (!hasAttomData(ATTOM_ENDPOINTS[key], entry?.response)) return false;
  if (key === 'property_detail') return true;
  const age = Date.now() - Date.parse(entry.fetched_at);
  return age >= 0 && age < CACHE_TTL_DAYS * 86400000;
}

// Answered for now: a fresh response, or ATTOM's recent "no record" (an older
// response, if any, is kept beside it and still shown).
function hasSettledEndpoint(rawPayload, key) {
  if (hasUsableEndpoint(rawPayload, key)) return true;
  const age = Date.now() - Date.parse(getRawPayloadEntry(rawPayload, key)?.empty_at);
  return age >= 0 && age < NO_RECORD_TTL_MS;
}

function buildRawPayload(home, existingRawPayload, endpointResponses, fetchedAtIso, fetchedAts = {}, emptyAts = {}) {
  const payload = normalizeRawPayload(existingRawPayload);
  const endpoints = { ...payload.endpoints };

  for (const [key, response] of Object.entries(endpointResponses || {})) {
    if (response == null) continue;
    endpoints[key] = {
      endpoint: ATTOM_ENDPOINTS[key] || null,
      request_params: attomEndpointParams(home, key),
      response,
      fetched_at: fetchedAts[key] || fetchedAtIso,
    };
  }
  // "No record" this time never erases the last response for the same request:
  // it stays, with when ATTOM said so.
  for (const [key, emptyAt] of Object.entries(emptyAts || {})) {
    const params = attomEndpointParams(home, key);
    const previous = endpoints[key] && JSON.stringify(endpoints[key].request_params) === JSON.stringify(params) ? endpoints[key] : null;
    endpoints[key] = {
      ...(previous || { endpoint: ATTOM_ENDPOINTS[key] || null, request_params: params, response: null, fetched_at: null }),
      empty_at: emptyAt || fetchedAtIso,
    };
  }

  return {
    provider: 'attom',
    address_snapshot: buildHomeAddressSnapshot(home),
    endpoints,
  };
}

async function getCachedRawAttom(homeId, { allowExpired = false } = {}) {
  try {
    let query = supabaseAdmin
      .from(ATTOM_RAW_CACHE_TABLE)
      .select('raw_payload, fetched_at, expires_at')
      .eq('home_id', homeId);

    if (!allowExpired) {
      query = query.gt('expires_at', new Date().toISOString());
    }

    const { data, error } = await query.maybeSingle();
    if (error) {
      logger.warn('AttomPropertyCache read error', { homeId, error: error.message });
      return null;
    }

    return data
      ? {
          rawPayload: normalizeRawPayload(data.raw_payload),
          fetchedAt: data.fetched_at,
          expiresAt: data.expires_at,
        }
      : null;
  } catch (err) {
    logger.error('AttomPropertyCache read exception', { homeId, error: err.message });
    return null;
  }
}

async function setCachedRawAttom(homeId, home, endpointResponses, existingRawPayload = null, fetchedAts = {}, emptyAts = {}) {
  try {
    let basePayload = existingRawPayload;
    if (!basePayload) {
      const existing = await getCachedRawAttom(homeId, { allowExpired: true });
      basePayload = existing?.rawPayload || null;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + CACHE_TTL_DAYS * 24 * 60 * 60 * 1000);
    const rawPayload = buildRawPayload(home, basePayload, endpointResponses, nowIso, fetchedAts, emptyAts);

    if (!Object.keys(rawPayload.endpoints || {}).length) {
      return basePayload || rawPayload;
    }

    const { error } = await supabaseAdmin
      .from(ATTOM_RAW_CACHE_TABLE)
      .upsert(
        {
          home_id: homeId,
          raw_payload: rawPayload,
          fetched_at: nowIso,
          expires_at: expiresAt.toISOString(),
          updated_at: nowIso,
        },
        { onConflict: 'home_id' }
      );

    if (error) {
      logger.warn('AttomPropertyCache write error', { homeId, error: error.message });
    }

    return rawPayload;
  } catch (err) {
    logger.error('AttomPropertyCache write exception', { homeId, error: err.message });
    return existingRawPayload;
  }
}

function validAttomPropertyDetail(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.property && typeof payload.property === 'object' && !Array.isArray(payload.property) && hasData(payload.property)) return payload;
  if (hasAttomData(ATTOM_ENDPOINTS.property_detail, payload.full_response)) return payload;
  return null;
}

function getStoredAttomPropertyDetail(home) {
  return validAttomPropertyDetail(home?.niche_data?.attom_property_detail);
}

function buildDetailResponseFromStoredPayload(attomPayload) {
  if (!attomPayload || typeof attomPayload !== 'object') return null;
  if (hasAttomData(ATTOM_ENDPOINTS.property_detail, attomPayload.full_response)) {
    return attomPayload.full_response;
  }
  if (attomPayload.property && typeof attomPayload.property === 'object') {
    return {
      status: attomPayload.status || null,
      property: [attomPayload.property],
    };
  }
  return null;
}

// True when the record was written: the Home row's change is what tells its
// household's open screens to read again (services/syncChangedService.js).
async function persistAttomPropertyDetailOnHome(home, attomPayload) {
  if (!home?.id || !attomPayload) return false;
  // A row read without niche_data can't show what's stored there, so it never
  // writes: that would replace the stored record and anything kept beside it.
  if (home.niche_data === undefined) return false;
  if (getStoredAttomPropertyDetail(home)) return false;

  let nicheData;
  try {
    nicheData = await changeNicheData(home.id, (stored) => ({ ...stored, attom_property_detail: attomPayload }));
  } catch (err) {
    logger.warn('Home ATTOM payload persist failed', { homeId: home.id, error: err.message });
    return false;
  }
  if (!nicheData) return false;

  home.niche_data = nicheData;
  return true;
}

// Where the Home is, for the area's price change. `fips`: the county its record names.
const homeArea = (home, fips = null) => ({ state: home.state, zip: home.zipcode, fips });

function buildProfileFromAttomResponses(home, { detailData, avmData, trendData }, fetchedAts = {}) {
  const property = detailData?.property?.[0] || {};
  const building = property.building || {};
  const roomPick = pickAttomRooms(building);
  const sl = pickAttomSummaryLot(property);
  const assessment = property.assessment || {};

  const avm = avmData?.property?.[0]?.avm || {};
  const avmAmount = avm.amount || {};

  const trendItem = trendData?.salesTrend?.[0] || {};

  const toNumberOrNull = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };

  // ATTOM AVM is ideal, but some environments/accounts only return property/detail.
  // Fall back to the county's market total when AVM is unavailable. An assessed
  // total is never an estimate: in many states it's a fraction of value by law.
  const fallbackMarketValue =
    toNumberOrNull(assessment?.market?.mktTtlValue)
    ?? toNumberOrNull(assessment?.market?.marketTtlValue)
    ?? toNumberOrNull(assessment?.market?.mktTotalValue);
  const assessedValue =
    toNumberOrNull(assessment?.assessed?.assdTtlValue)
    ?? toNumberOrNull(assessment?.assessed?.assessedTtlValue)
    ?? toNumberOrNull(assessment?.assessed?.assdTotalValue);

  // A trend nobody observed is missing, not flat.
  let zipMedianSalePriceTrend = null;
  if (trendItem.medianSalePrice && trendItem.prevMedianSalePrice) {
    const current = parseFloat(trendItem.medianSalePrice);
    const previous = parseFloat(trendItem.prevMedianSalePrice);
    if (current > previous * 1.02) zipMedianSalePriceTrend = 'up';
    else if (current < previous * 0.98) zipMedianSalePriceTrend = 'down';
    else zipMedianSalePriceTrend = 'flat';
  }

  // Facts the county record lacked that the household's own entries fill
  // in; the section's source label says so (placeIntelligenceService).
  const householdFields = [
    ['year_built', sl.year_built, home.year_built],
    ['sqft', sl.sqft, home.sq_ft],
    ['bedrooms', roomPick.bedrooms, home.bedrooms],
    ['bathrooms', roomPick.bathrooms, home.bathrooms],
    ['lot_sqft', sl.lot_sq_ft, home.lot_sq_ft],
    ['property_type', sl.raw_property_type, home.home_type],
  ].filter(([, county, own]) => county == null && own != null).map(([field]) => field);

  return {
    home_id: home.id,
    address_summary: `${home.city}, ${home.state} ${home.zipcode}`,
    // False when ATTOM answered only with a value model or the ZIP trend.
    county_record: Boolean(detailData?.property?.[0]),
    household_fields: householdFields,
    year_built: sl.year_built ?? home.year_built ?? null,
    sqft: sl.sqft ?? home.sq_ft ?? null,
    bedrooms: roomPick.bedrooms ?? home.bedrooms ?? null,
    bathrooms: roomPick.bathrooms ?? home.bathrooms ?? null,
    lot_sqft: sl.lot_sq_ft ?? home.lot_sq_ft ?? null,
    property_type: sl.raw_property_type ?? home.home_type ?? null,
    estimated_value: toNumberOrNull(avmAmount.value) ?? fallbackMarketValue,
    value_range_low: toNumberOrNull(avmAmount.low),
    value_range_high: toNumberOrNull(avmAmount.high),
    // The score Property details shows as "Confidence score" (serializers/countyRecordSerializer.js).
    value_confidence: toNumberOrNull(avmAmount.scr),
    // When ATTOM gave the value estimate: a refresh that finds nothing keeps
    // the last one, which then shows with this date.
    value_as_of: avmAmount.value != null ? fetchedAts.attomavm_detail || null : null,
    assessed_value: assessedValue,
    zip_median_value: null,
    zip_median_sale_price_trend: zipMedianSalePriceTrend,
    // The home's outline for the Today sky (services/place/houseShape.js).
    house: detailData?.property?.[0] ? houseFromAttomProperty(detailData.property[0]) : null,
    cached_at: new Date().toISOString(),
    source: 'attom',
  };
}

// The facts the value card reads (services/homeValueCard.js): the confirmed owner's, like the value.
const COUNTY_VALUE_FACTS = ['market_value', 'assessed_value', 'taxable_value', 'value_year', 'sale_price', 'sale_date', 'sale_month', 'sale_parcels'];

/**
 * What anyone but the confirmed owner reads of a profile: the Home's facts. The value is the owner's, as on Place.
 * A list of what may go out, so a new value field never reaches them by default.
 */
function factsOnly(profile) {
  const facts = ['home_id', 'address_summary', 'county_record', 'household_fields', 'year_built', 'sqft', 'bedrooms',
    'bathrooms', 'lot_sqft', 'size_on_record', 'property_type', 'house', 'cached_at', 'source', 'provenance'];
  return Object.fromEntries(facts.filter((field) => field in profile).map((field) => [field, profile[field]]));
}

/**
 * A PropertyProfile from a Home's copy of its county record: the same fields
 * every screen already reads, with where they came from. Bedrooms, baths and size
 * show the household's own entry first (a person may know better than the roll,
 * and it is their home), but a column Add Home only filled from ATTOM's saved copy
 * isn't one, so the record's number shows (householdFacts.prefilledFromCopy); year
 * built and lot are the record's. For the apps in the stores `estimated_value` is
 * the county's own market value: a county's estimate of
 * market value, and never a fractional assessment (facts.js), and not a bare land
 * parcel's value, which would read as the home's. A level 1 estimate
 * (propertyRecords/valueEstimate.js) takes that place, with its range; a rough one can't
 * carry its label under their fixed "Estimated home value", so it stays on the card.
 */
function buildProfileFromRecord(home, copy, estimate = null, similar = null) {
  const facts = copy.facts || {};
  const building = copy.building || {};
  // A condo's account lists the complex's common land, and a tower's lot isn't an apartment's.
  const ownLot = copy.match !== 'building_only' && copy.subject?.kind !== 'unit';
  const lotFromAcres = facts.lot_acres ? Math.round(facts.lot_acres * 43560) : null;
  const countyLot = ownLot ? facts.lot_sqft ?? lotFromAcres : null;
  const countyFacts = [
    ['year_built', facts.year_built ?? building.year_built ?? null, home.year_built, false],
    ['sqft', facts.living_sqft ?? null, home.sq_ft, true, 'living_sqft'],
    ['bedrooms', facts.bedrooms ?? null, home.bedrooms, true, 'bedrooms'],
    ['bathrooms', facts.bathrooms ?? null, home.bathrooms, true, 'bathrooms'],
    ['lot_sqft', countyLot, home.lot_sq_ft, false],
  ];
  const shown = {};
  const householdFields = [];
  for (const [field, county, column, ownFirst, fact] of countyFacts) {
    const own = county != null && householdFacts.prefilledFromCopy(fact, column, home.niche_data) ? null : column;
    // Whole numbers: the apps in the stores decode these as integers, and a county may write 1234.5.
    const figure = ownFirst ? own ?? county : county ?? own ?? null;
    shown[field] = typeof figure === 'number' && field !== 'bathrooms' ? Math.round(figure) : figure;
    if (own != null && (county == null || (ownFirst && !householdFacts.columnAgrees(field, own, county)))) householdFields.push(field);
  }
  const provenance = homeRecords.provenanceOf(copy);
  // A lot size the county's parcel map measured, shown here as the record's, says so on the card's source line while the
  // county's mapped_lots switch is on (propertyRecords/router.js): "... · lot size measured from Mecklenburg County's parcel map".
  const lotWords = countyLot != null ? copy.mapped?.from?.lot_sqft || copy.mapped?.from?.lot_acres || null : null;
  const lotNote = lotWords ? ` \u00b7 lot size ${lotWords.charAt(0).toLowerCase()}${lotWords.slice(1)}` : '';
  const measured = estimate?.level === 1 ? estimate : null;
  const value = measured?.value ?? (copy.match === 'parcel_only' ? null : facts.market_value ?? null);
  const yearLead = facts.value_year ? `${facts.value_year} value. ` : '';
  return {
    home_id: home.id,
    address_summary: `${home.city}, ${home.state} ${home.zipcode}`,
    area: homeArea(home, copy.jurisdiction),
    county_record: true,
    household_fields: householdFields,
    ...shown,
    // Any size the county gives, whatever it calls it: Place leaves its estimated size out then.
    size_on_record: facts.living_sqft ?? facts.usable_sqft ?? facts.gross_sqft ?? null,
    property_type: home.home_type || copy.home_type || null,
    estimated_value: value,
    value_range_low: measured?.low ?? null,
    value_range_high: measured?.high ?? null,
    value_confidence: null,
    value_as_of: value != null ? `${copy.as_of}T12:00:00.000Z` : null,
    assessed_value: facts.assessed_value ?? null,
    zip_median_value: null,
    zip_median_sale_price_trend: null,
    // Today's house is drawn the way the household says it is.
    house: houseFromRecord({ ...copy, facts: householdFacts.factsWithEntries(copy.facts, home.niche_data) }),
    cached_at: `${copy.as_of}T12:00:00.000Z`,
    source: 'record',
    provenance: householdFields.length || lotNote ? { ...provenance, label: `${provenance.label}${householdFields.length ? ', with details your household entered' : ''}${lotNote}` } : provenance,
    ...(value != null ? {
      value_title: measured ? 'Estimated value' : 'County market value',
      value_provenance: {
        ...provenance,
        method: measured ? 'estimate' : provenance.method,
        label: measured ? `Estimated from the county's value and recent sales. Not an appraisal. ${provenance.label}` : `${yearLead}${provenance.label}`,
      },
    } : {}),
    ...(estimate ? { estimate } : {}),
    // The county's value beside similar houses on the street (propertyRecords/similarHomes.js): the owner's, like the value.
    ...(similar ? { similar_homes: similar } : {}),
    county_values: Object.fromEntries(COUNTY_VALUE_FACTS.filter((name) => facts[name] !== undefined).map((name) => [name, facts[name]])),
    value_match: copy.match,
    // The card says for itself when only the building was found.
    value_card_source: homeRecords.provenanceOf({ ...copy, match: 'exact' }).label,
  };
}

/**
 * Build a fallback PropertyProfile from Home table data alone.
 * Used when ATTOM API data is unavailable.
 */
function buildFallbackProfile(home) {
  const ownFacts = householdFacts.factsWithEntries({}, home.niche_data);
  return {
    home_id: home.id,
    address_summary: `${home.city}, ${home.state} ${home.zipcode}`,
    area: homeArea(home),
    county_record: false,
    household_fields: [
      ['year_built', 'year_built'], ['sqft', 'sq_ft'], ['bedrooms', 'bedrooms'],
      ['bathrooms', 'bathrooms'], ['lot_sqft', 'lot_sq_ft'], ['property_type', 'home_type'],
    ].filter(([, column]) => home[column]).map(([field]) => field),
    year_built: home.year_built || null,
    sqft: home.sq_ft || null,
    bedrooms: home.bedrooms || null,
    bathrooms: home.bathrooms || null,
    lot_sqft: home.lot_sq_ft || null,
    property_type: home.home_type || null,
    estimated_value: null,
    value_range_low: null,
    value_range_high: null,
    value_confidence: null,
    zip_median_value: null,
    zip_median_sale_price_trend: null,
    house: Object.keys(ownFacts).length ? houseFromRecord({ facts: ownFacts }) : null,
    cached_at: new Date().toISOString(),
    source: 'fallback',
  };
}

// ── Cache layer ────────────────────────────────────────────────────────────

/**
 * A row saved before the value mappings were fixed: its "ZIP median" was the home's
 * assessed total, and that total could also be its estimate. The default "flat"
 * can't be told apart from a measured one.
 */
function withoutOldMappings(profile) {
  if (!profile?.zip_median_value) return profile;
  const assessedAsEstimate = profile.estimated_value === profile.zip_median_value && !profile.value_as_of;
  return {
    ...profile,
    ...(assessedAsEstimate ? { estimated_value: null } : {}),
    assessed_value: profile.assessed_value ?? profile.zip_median_value,
    zip_median_value: null,
  };
}

/**
 * Read a cached PropertyProfile for the given home.
 * Returns null on cache miss or expiry.
 */
async function getCachedProfile(homeId, { allowExpired = false } = {}) {
  try {
    let query = supabaseAdmin
      .from('PropertyIntelligenceCache')
      .select('profile, fetched_at, expires_at, source')
      .eq('home_id', homeId);
    if (!allowExpired) query = query.gt('expires_at', new Date().toISOString());
    const { data, error } = await query.maybeSingle();

    if (error) {
      logger.warn('PropertyIntelligenceCache read error', { homeId, error: error.message });
      return null;
    }

    if (!data) return null;
    return {
      profile: withoutOldMappings(data.profile),
      fetchedAt: data.fetched_at,
      source: data.source,
      expired: new Date(data.expires_at).getTime() <= Date.now(),
    };
  } catch (err) {
    logger.error('PropertyIntelligenceCache read exception', { homeId, error: err.message });
    return null;
  }
}

/**
 * Write / upsert a cached PropertyProfile.
 */
async function setCachedProfile(homeId, profile, source, ttlDays = CACHE_TTL_DAYS) {
  try {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);

    const { error } = await supabaseAdmin
      .from('PropertyIntelligenceCache')
      .upsert(
        {
          home_id: homeId,
          profile,
          fetched_at: now.toISOString(),
          expires_at: expiresAt.toISOString(),
          source,
        },
        { onConflict: 'home_id' }
      );

    if (error) {
      logger.warn('PropertyIntelligenceCache write error', { homeId, error: error.message });
    }
  } catch (err) {
    logger.error('PropertyIntelligenceCache write exception', { homeId, error: err.message });
  }
}

/**
 * A database read that one request makes once: `reads` is a Map the request
 * passes to every call that may make it (Place asks getProfile and the
 * exemption check about the same Home). Without one, each call reads.
 */
function readOnce(reads, key, read) {
  if (!reads) return read();
  if (!reads.has(key)) reads.set(key, read());
  return reads.get(key);
}

const readRawAttom = (reads, homeId) => readOnce(reads, `raw:${homeId}`, () => getCachedRawAttom(homeId, { allowExpired: true }));

/**
 * A Home's ATTOM responses, database first: the per-home copy, the record the
 * Home stores, Add Home's copy for its address, then the shared copy of each
 * request. Every response is the last one at any age (a refresh that finds
 * nothing never erases it); `pendingKeys` are those still missing or out of
 * date. With `fetch` (a background lookup) ATTOM is asked for those and the
 * answers saved; without it the database alone answers, and `reads` (readOnce)
 * lets another call in the same request reuse those reads.
 */
async function getOrFetchAttomResponsesForHome(home, requestedKeys, { fetch = true, reads = null } = {}) {
  let rawCache = await readRawAttom(fetch ? null : reads, home.id);
  let rawPayload = rawCache?.rawPayload || null;

  const responses = {};
  const sources = {};
  const fetchedAts = {};
  const settled = new Set();

  for (const key of requestedKeys) {
    const entry = getRawPayloadEntry(rawPayload, key);
    const sameRequest = entry?.request_params
      ? JSON.stringify(entry.request_params) === JSON.stringify(attomEndpointParams(home, key))
      : JSON.stringify(rawPayload?.address_snapshot) === JSON.stringify(buildHomeAddressSnapshot(home));
    if (!sameRequest) continue;
    if (hasAttomData(ATTOM_ENDPOINTS[key], entry?.response)) {
      responses[key] = entry.response;
      sources[key] = 'cache';
      fetchedAts[key] = entry.fetched_at;
    }
    if (hasSettledEndpoint(rawPayload, key)) settled.add(key);
  }

  if (requestedKeys.includes('property_detail') && responses.property_detail == null) {
    // A Home made before Add Home's lookup landed: that copy is the same record.
    const storedPayload = getStoredAttomPropertyDetail(home)
      || await readOnce(fetch ? null : reads, `address:${home.address_id}`, () => getAddressAttomPropertyDetail(home.address_id));
    const storedResponse = buildDetailResponseFromStoredPayload(storedPayload);
    if (storedResponse) {
      responses.property_detail = storedResponse;
      sources.property_detail = 'home';
      fetchedAts.property_detail = storedPayload.fetched_at;
      settled.add('property_detail');
      rawPayload = await setCachedRawAttom(home.id, home, { property_detail: storedResponse }, rawPayload, { property_detail: storedPayload.fetched_at });
    }
  }

  const missingKeys = requestedKeys.filter((key) => !settled.has(key));
  if (missingKeys.length) {
    const results = await Promise.all(missingKeys.map(async (key) => {
      const params = attomEndpointParams(home, key);
      return [key, fetch
        ? await attomRequest(ATTOM_ENDPOINTS[key], params, SCREEN_LOOKUP)
        : await readOnce(reads, `response:${key}:${JSON.stringify(params)}`, () => attomRequest(ATTOM_ENDPOINTS[key], params, { ...SCREEN_LOOKUP, cacheOnly: true }))];
    }));
    const fetchedResponses = {};
    const emptyAts = {};
    for (const [key, result] of results) {
      if (result.json != null && !result.stale) {
        responses[key] = result.json;
        sources[key] = 'attom';
        fetchedAts[key] = result.fetchedAt;
        fetchedResponses[key] = result.json;
        settled.add(key);
        continue;
      }
      // An older shared copy still answers.
      if (result.json != null && responses[key] == null) {
        responses[key] = result.json;
        sources[key] = 'cache';
        fetchedAts[key] = result.fetchedAt;
      }
      if (result.noResult) {
        settled.add(key);
        emptyAts[key] = result.emptyAt;
      } else if (responses[key] == null) {
        sources[key] = 'unavailable';
      }
    }
    if (Object.keys(fetchedResponses).length || Object.keys(emptyAts).length) {
      rawPayload = await setCachedRawAttom(home.id, home, fetchedResponses, rawPayload, fetchedAts, emptyAts);
    }
  }

  return {
    responses,
    sources,
    rawPayload,
    fetchedAts,
    noResultKeys: requestedKeys.filter((key) => settled.has(key) && responses[key] == null),
    pendingKeys: requestedKeys.filter((key) => !settled.has(key)),
  };
}

/**
 * Merge property detail, AVM and sales trend into a normalized PropertyProfile
 * (null when ATTOM has none of them).
 */
function profileFromResponses(home, { responses, fetchedAts }) {
  const detailData = responses.property_detail;
  const avmData = responses.attomavm_detail;
  const trendData = responses.salestrend_snapshot;
  if (!detailData && !avmData && !trendData) return null;
  return buildProfileFromAttomResponses(home, { detailData, avmData, trendData }, fetchedAts);
}

// ── Background lookups ─────────────────────────────────────────────────────
//
// One lookup per Home (and set of endpoints) or per Add Home address at a time
// in this process; servers share theirs through the cache (SCREEN_LOOKUP). A
// Home's lookup saves ATTOM's answers to the same caches and writes the record
// on the Home last: that row's change tells the household's open Place and
// Property details to read again. A lookup that writes nothing to the Home
// sends the same signal itself, also when it fails.
const HOME_LOOKUP_SELECT = 'id, address, address2, city, state, zipcode, address_id, year_built, sq_ft, bedrooms, bathrooms, lot_sq_ft, home_type, niche_data';
const runningLookups = new Map();
const failedLookups = new GeoCache(5000);

function lookupState(id) {
  if (runningLookups.has(id)) return 'pending';
  return failedLookups.get(id) ? 'failed' : null;
}

// Runs `work` (resolving true when everything was answered) in the background
// unless it is running or failed a moment ago. Returns 'pending' or 'failed'.
function startLookup(id, work, onDone) {
  const state = lookupState(id);
  if (state) return state;
  const run = (async () => {
    let outcome = null;
    try {
      outcome = await work();
      if (outcome?.complete) failedLookups.delete(id);
      else failedLookups.set(id, true, RETRY_AFTER_FAILURE_MS);
    } catch (err) {
      failedLookups.set(id, true, RETRY_AFTER_FAILURE_MS);
      logger.warn('ATTOM background lookup failed', { lookup: id.split(':')[0], error: err.message });
    } finally {
      runningLookups.delete(id);
    }
    if (onDone) await onDone(outcome);
  })();
  runningLookups.set(id, run);
  return 'pending';
}

/**
 * Looks a Home's missing or out-of-date ATTOM responses up in the background.
 * @returns {'pending'|'failed'|null} null when ATTOM isn't configured
 */
function lookupHome(home, keys) {
  if (!process.env.ATTOM_API_KEY || !home?.id) return null;
  return startLookup(`home:${home.id}:${keys.join(',')}`, async () => {
    // The row as it is now: the lookup ends seconds after the screen read it.
    const { data: current, error } = await supabaseAdmin.from('Home').select(HOME_LOOKUP_SELECT).eq('id', home.id).maybeSingle();
    if (error) throw error;
    if (!current) return { complete: true, wroteHome: false };
    const found = await getOrFetchAttomResponsesForHome(current, keys);
    const profile = keys.length > 1 ? profileFromResponses(current, found) : null;
    if (profile) await setCachedProfile(current.id, profile, profile.source);
    let wroteHome = false;
    if (found.responses.property_detail && !getStoredAttomPropertyDetail(current)) {
      const bundle = buildAttomPropertyDetailResult(found.responses.property_detail, found.fetchedAts.property_detail || new Date().toISOString());
      wroteHome = await persistAttomPropertyDetailOnHome(current, bundle.attomPayload);
    }
    return { complete: found.pendingKeys.length === 0, wroteHome };
  }, (outcome) => (outcome?.wroteHome ? null : syncChanged.publishHomeChange(home.id)));
}

// Waits for a running lookup, at most `ms`.
async function settleLookup(id, ms) {
  const run = runningLookups.get(id);
  if (!run) return;
  let timer = null;
  await Promise.race([run, new Promise((resolve) => { timer = setTimeout(resolve, ms); })]);
  clearTimeout(timer);
}

function buildAttomPropertyDetailResult(detailData, fetchedAtIso = new Date().toISOString()) {
  if (!detailData?.property?.[0]) {
    return { snapshot: null, detailData: detailData || null, attomPayload: null };
  }

  const property = detailData.property[0];
  const building = property.building || {};
  const roomPick = pickAttomRooms(building);
  const sl = pickAttomSummaryLot(property);

  const snapshot = {
    bedrooms: Number.isFinite(roomPick.bedrooms) ? roomPick.bedrooms : null,
    bathrooms: Number.isFinite(roomPick.bathrooms) ? roomPick.bathrooms : null,
    sqft: Number.isFinite(sl.sqft) ? sl.sqft : null,
    lot_sqft: Number.isFinite(sl.lot_sq_ft) ? sl.lot_sq_ft : null,
    year_built: Number.isFinite(sl.year_built) ? sl.year_built : null,
    raw_property_type: sl.raw_property_type,
    source: 'attom',
  };

  return {
    snapshot,
    detailData,
    attomPayload: {
      provider: 'attom',
      endpoint: ATTOM_ENDPOINTS.property_detail,
      fetched_at: fetchedAtIso,
      status: detailData.status || null,
      property,
      full_response: detailData,
    },
  };
}

/**
 * The Home's county record (ATTOM /property/detail), from the database. A
 * Home without one gets it looked up in the background ('LOOKUP_PENDING'):
 * the record is stored on the Home when it lands, and that change tells the
 * screens showing it to read again. `wait` asks ATTOM before answering.
 * `reads`: the request's shared reads (readOnce).
 */
async function getHomeAttomPropertyDetail(home, { wait = false, reads = null } = {}) {
  const storedPayload = getStoredAttomPropertyDetail(home);
  // The Home's own record answers without writing the raw cache: a copy on
  // every read pushed that row's expiry out each time, so its value estimate
  // never refreshed. The value lookup copies the record there when it's missing.
  if (storedPayload) {
    return {
      attomPayload: storedPayload,
      source: 'home',
      unavailableReason: null,
    };
  }

  const { responses, sources, rawPayload, noResultKeys, pendingKeys } = await getOrFetchAttomResponsesForHome(home, ['property_detail'], { fetch: wait, reads });
  const detailData = responses.property_detail;

  if (detailData == null) {
    let unavailableReason = process.env.ATTOM_API_KEY ? 'ATTOM_UNAVAILABLE' : 'ATTOM_NOT_CONFIGURED';
    if (noResultKeys.includes('property_detail')) unavailableReason = 'NO_PROPERTY_FOUND';
    else if (!wait && pendingKeys.length && lookupHome(home, ['property_detail']) === 'pending') unavailableReason = 'LOOKUP_PENDING';
    return {
      attomPayload: null,
      source: sources.property_detail || 'unavailable',
      unavailableReason,
    };
  }

  const bundle = buildAttomPropertyDetailResult(
    detailData,
    getRawPayloadFetchedAt(rawPayload, 'property_detail') || new Date().toISOString(),
  );

  if (!bundle.attomPayload) {
    return {
      attomPayload: null,
      source: sources.property_detail || 'cache',
      unavailableReason: 'NO_PROPERTY_FOUND',
    };
  }

  await persistAttomPropertyDetailOnHome(home, bundle.attomPayload);

  return {
    attomPayload: bundle.attomPayload,
    source: sources.property_detail || 'cache',
    unavailableReason: null,
  };
}

/**
 * ATTOM's value estimate for a home as last cached (Place asks for it), or
 * null. Never asks ATTOM itself: Property details shows only what's on file.
 */
async function getCachedAttomValue(homeId) {
  const cached = await getCachedRawAttom(homeId, { allowExpired: true });
  const avm = getRawPayloadResponse(cached?.rawPayload, 'attomavm_detail')?.property?.[0]?.avm;
  return avm && typeof avm === 'object' && !Array.isArray(avm) ? avm : null;
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Get a PropertyProfile for a home from the database: the normalized cache,
 * else built from the raw ATTOM cache / stored home payload. Whatever is
 * missing or out of date is looked up in the background (`lookup`: 'pending',
 * or 'failed' for a lookup that failed a moment ago); `wait` asks ATTOM first.
 *
 * @param {string} homeId  UUID of the Home record
 * @returns {Promise<{ profile: object, source: 'cache'|'attom'|'fallback'|'cache_stale'|'error', lookup: string|null }>}
 */
// Fallback (home-row) profiles cache briefly so a transient ATTOM
// outage can't shadow real data for the full 30-day budget.
const FALLBACK_TTL_DAYS = 1;
// A fallback profile already stored as it would be written now isn't written
// again for this long: a rewrite only moves its one-day expiry, which the
// Pulse's neighborhood facts read (they skip expired rows).
const FALLBACK_REWRITE_MS = 60 * 60 * 1000;

const withoutCachedAt = ({ cached_at: _cachedAt, ...profile } = {}) => profile;

function fallbackStored(stored, profile) {
  if (stored?.source !== 'fallback' || stored.expired) return false;
  const age = Date.now() - Date.parse(stored.fetchedAt);
  if (!(age >= 0 && age < FALLBACK_REWRITE_MS)) return false;
  return isDeepStrictEqual(withoutCachedAt(stored.profile), withoutCachedAt(JSON.parse(JSON.stringify(profile))));
}

const HOME_LOOKUP_COLUMNS = HOME_LOOKUP_SELECT.split(',').map((column) => column.trim());

// getProfile's columns from a Home row the caller already holds, or null when it lacks one (getProfile then reads).
function lookupRowOf(row) {
  if (!row || !HOME_LOOKUP_COLUMNS.every((column) => column in row)) return null;
  return Object.fromEntries(HOME_LOOKUP_COLUMNS.map((column) => [column, row[column]]));
}

/**
 * Profiles cached before the house outline existed have no `house` key. Read
 * it once from the stored ATTOM record (the raw cache, then the copy on the
 * Home; never a live, billed call) and keep it on the cached row without
 * touching its expiry. `raw` and `home`: those reads, when the caller has made them.
 */
async function withHouseShape(homeId, profile, raw = undefined, home = null) {
  if (!profile || profile.house !== undefined || profile.source !== 'attom') return profile;
  try {
    const rawCache = raw === undefined ? await getCachedRawAttom(homeId, { allowExpired: true }) : raw;
    let detail = getRawPayloadResponse(rawCache?.rawPayload, 'property_detail');
    if (!detail) {
      let stored = home;
      if (!stored) {
        const { data, error: homeError } = await supabaseAdmin
          .from('Home').select('id, niche_data').eq('id', homeId).maybeSingle();
        if (homeError) throw homeError;
        stored = data;
      }
      detail = buildDetailResponseFromStoredPayload(getStoredAttomPropertyDetail(stored));
    }
    const upgraded = { ...profile, house: detail?.property?.[0] ? houseFromAttomProperty(detail.property[0]) : null };
    const { error } = await supabaseAdmin
      .from('PropertyIntelligenceCache')
      .update({ profile: upgraded })
      .eq('home_id', homeId);
    if (error) logger.warn('PropertyIntelligenceCache house write error', { homeId, error: error.message });
    return upgraded;
  } catch (err) {
    logger.warn('PropertyIntelligence house shape read failed', { homeId, error: err.message });
    return profile;
  }
}

/**
 * `home`: the Home's row when the caller has read it with getProfile's columns
 * (HOME_LOOKUP_SELECT; Place reads them with its own row), so it isn't read
 * again. `reads`: the request's shared reads (readOnce).
 */
async function getProfile(homeId, { wait = false, home: callerRow = null, reads: requestReads = null } = {}) {
  const given = lookupRowOf(callerRow);
  let rowRead = given ? Promise.resolve({ data: given, error: null }) : null;
  const readRow = () => (rowRead ??= Promise.resolve(supabaseAdmin.from('Home').select(HOME_LOOKUP_SELECT).eq('id', homeId).maybeSingle()));
  // A Home with a county record answers from it, and a live county never reads ATTOM's copies or calls ATTOM.
  if (propertyRecordsConfig.enabled()) {
    const { data: row, error } = await readRow();
    if (error || !row) {
      logger.warn('PropertyIntelligence home not found', { homeId, error: error?.message });
      return { profile: null, source: 'error', lookup: null };
    }
    propertyRecords.shadow(homeRecords.homeAddress(row));
    const found = await homeRecords.forHome(row);
    if (found?.copy) {
      const [estimate, similar] = await Promise.all([valueEstimate.forCopy(found.copy, row), similarHomes.forHome(row, found.copy)]);
      return { profile: buildProfileFromRecord(row, found.copy, estimate, similar), source: 'cache', lookup: null };
    }
    if (found) return { profile: buildFallbackProfile(row), source: 'fallback', lookup: found.lookup === 'pending' ? 'pending' : null };
  }

  // The profile is read once, at any age; a screen (no `wait`) reads the raw
  // copy beside it, since every way on from here reads that copy.
  const reads = wait ? null : (requestReads || new Map());
  const [stored, rawRead] = await Promise.all([
    getCachedProfile(homeId, { allowExpired: true }),
    reads ? readRawAttom(reads, homeId) : null,
  ]);
  const cached = stored && !stored.expired ? stored : null;
  // An aggregate containing building facts can still be missing its AVM or
  // ZIP trend. It must not hide an empty endpoint for another 30 days, or
  // renew the freshness of an older provider response on every rebuild.
  // ATTOM's recent "no record" counts as answered.
  let raw = null;
  if (cached?.source === 'attom') raw = reads ? rawRead : await getCachedRawAttom(homeId, { allowExpired: true });
  const complete = PROFILE_KEYS.every((key) => hasSettledEndpoint(raw?.rawPayload, key));
  if (cached && cached.source === 'attom' && cached.profile?.county_record !== false && complete) {
    logger.info('PropertyIntelligence cache hit', { homeId });
    return { profile: await withHouseShape(homeId, cached.profile, raw, given), source: 'cache', lookup: null };
  }

  const { data: home, error: homeError } = await readRow();

  if (homeError || !home) {
    logger.warn('PropertyIntelligence home not found', { homeId, error: homeError?.message });
    return { profile: null, source: 'error', lookup: null };
  }

  const found = await getOrFetchAttomResponsesForHome(home, PROFILE_KEYS, { fetch: wait, reads });
  const lookup = !wait && found.pendingKeys.length ? lookupHome(home, PROFILE_KEYS) : null;
  let profile = profileFromResponses(home, found);
  if (!profile) {
    // ATTOM gave nothing yet (a lookup running, an outage, or no coverage).
    // Database first: an EXPIRED row holding real ATTOM data beats a thin
    // fallback — serve it stale and leave it in place.
    if (stored && stored.source === 'attom' && stored.profile) {
      logger.info('PropertyIntelligence serving expired ATTOM cache (API unavailable)', { homeId });
      return { profile: await withHouseShape(homeId, stored.profile, { rawPayload: found.rawPayload }, home), source: 'cache_stale', lookup };
    }
    if (!process.env.ATTOM_API_KEY) {
      logger.info('ATTOM_API_KEY not configured and no cached ATTOM payload, using fallback profile', { homeId });
    }
    profile = buildFallbackProfile(home);
    // While a lookup runs, its answer replaces this; nothing to keep.
    if (lookup !== 'pending' && !fallbackStored(stored, profile)) await setCachedProfile(homeId, profile, profile.source, FALLBACK_TTL_DAYS);
    return { profile, source: profile.source, lookup };
  }

  // The background lookup saves the profile it completes.
  if (!found.pendingKeys.length) await setCachedProfile(homeId, profile, profile.source);
  return { profile, source: profile.source, lookup };
}

/**
 * Full ATTOM /property/detail result + parsed form snapshot (single HTTP call).
 * Works before a Home row exists; the full response is stored by request.
 *
 * @returns {{ snapshot: object|null, detailData: object|null, attomPayload: object|null }}
 */
async function fetchAttomPropertyDetailBundle(p, options = {}) {
  const home = {
    address: p.address,
    address2: p.address2 || p.unit_number || null,
    city: p.city,
    state: p.state,
    zipcode: p.zipcode,
  };
  const addrParams = attomAddressParams(home);
  const { json: detailData, fetchedAt, noResult } = await attomRequest(ATTOM_ENDPOINTS.property_detail, addrParams, options);
  const bundle = buildAttomPropertyDetailResult(detailData, fetchedAt);

  if (!bundle.attomPayload) {
    if (process.env.ATTOM_LOG_RESPONSES === '1') {
      logger.info('ATTOM property/detail: no property[0]', {
        propertyLen: Array.isArray(detailData?.property) ? detailData.property.length : null,
      });
    }
    // ATTOM answered "no record" (rather than failing).
    return { ...bundle, noResult };
  }

  if (process.env.ATTOM_LOG_RESPONSES === '1') {
    logger.info('ATTOM property/detail parsed snapshot', {
      propertySummaryKeys: bundle.attomPayload.property.summary ? Object.keys(bundle.attomPayload.property.summary) : [],
      buildingKeys: bundle.attomPayload.property.building ? Object.keys(bundle.attomPayload.property.building) : [],
      roomsKeys: bundle.attomPayload.property.building?.rooms ? Object.keys(bundle.attomPayload.property.building.rooms) : [],
      sizeKeys: bundle.attomPayload.property.building?.size ? Object.keys(bundle.attomPayload.property.building.size) : [],
    });
  }

  return bundle;
}

async function fetchAttomPropertyDetailSnapshot(p) {
  const bundle = await fetchAttomPropertyDetailBundle(p);
  return bundle.snapshot;
}

// Add Home looks an address up before its Home exists. The server keeps that
// answer under the validated address (its HomeAddress id), so the new Home
// stores the server's own copy, never one an app sends back, and a second
// lookup of the same address reuses the stored property facts.
const ADDRESS_DETAIL_SECTION = 'attom_property_detail';

function addressDetailCacheKey(addressId) {
  return `address:${addressId}`;
}

function addressRequest(address) {
  return {
    address: address.address_line1_norm,
    address2: address.address_line2_norm,
    city: address.city_norm,
    state: address.state,
    zipcode: address.postal_code,
  };
}

const NO_ADDRESS_RECORD = Object.freeze({ snapshot: null, detailData: null, attomPayload: null });
// How long Add Home's follow-up ('check') waits for a running lookup: just
// past ATTOM's own timeout.
const ADDRESS_CHECK_WAIT_MS = FETCH_TIMEOUT_MS + 1000;

// The lookup itself: the server's copy while it's present, else one
// /property/detail call by the address as validated, kept under the address.
async function readThroughAddress(address) {
  let noResult = false;
  const { payload } = await placeSectionCache.readThrough({
    cacheKey: addressDetailCacheKey(address.id),
    sectionId: ADDRESS_DETAIL_SECTION,
    reuseStored: true,
    isUsable: (payload) => Boolean(validAttomPropertyDetail(payload)),
    ttlMs: CACHE_TTL_DAYS * 24 * 60 * 60 * 1000,
    fetch: async () => {
      const bundle = await fetchAttomPropertyDetailBundle(addressRequest(address), SCREEN_LOOKUP);
      noResult = Boolean(bundle.noResult);
      return bundle.attomPayload;
    },
  });
  const stored = validAttomPropertyDetail(payload);
  return { ...buildAttomPropertyDetailResult(buildDetailResponseFromStoredPayload(stored), stored?.fetched_at), noResult };
}

// What the database knows about the address without asking ATTOM: Add Home's
// copy, the shared copy of the same request (kept under the address too), or
// ATTOM's remembered "no record".
async function storedForAddress(address) {
  let stored = await getAddressAttomPropertyDetail(address.id);
  if (!stored) {
    const shared = await attomRequest(ATTOM_ENDPOINTS.property_detail, attomAddressParams(addressRequest(address)),
      { ...SCREEN_LOOKUP, cacheOnly: true });
    if (shared.json) {
      stored = buildAttomPropertyDetailResult(shared.json, shared.fetchedAt).attomPayload;
      if (stored) {
        await placeSectionCache.writeRow(addressDetailCacheKey(address.id), ADDRESS_DETAIL_SECTION, stored,
          CACHE_TTL_DAYS * 24 * 60 * 60 * 1000, stored.fetched_at || new Date().toISOString(), true);
      }
    } else if (shared.noResult) {
      return { stored: null, none: true };
    }
  }
  return { stored, none: false };
}

// A Home created at this address before its lookup landed gets the record now;
// that row's change tells its household's open screens.
async function storeOnHomesAtAddress(addressId, attomPayload) {
  const { data: homes, error } = await supabaseAdmin.from('Home').select('id, niche_data').eq('address_id', addressId);
  if (error) {
    logger.warn('Homes at a looked-up address unreadable', { error: error.message });
    return;
  }
  for (const home of homes || []) await persistAttomPropertyDetailOnHome(home, attomPayload);
}

function lookupAddress(address) {
  if (!process.env.ATTOM_API_KEY) return null;
  return startLookup(`address:${address.id}`, async () => {
    const bundle = await readThroughAddress(address);
    if (bundle.attomPayload) await storeOnHomesAtAddress(address.id, bundle.attomPayload);
    return { complete: Boolean(bundle.attomPayload || bundle.noResult) };
  });
}

/**
 * Add Home's lookup for a validated address, by the address as validated
 * (never as typed). `lookup`:
 *   'wait'        ask ATTOM before answering (app builds before November 2026)
 *   'background'  answer from the database at once; a missing record is looked
 *                 up in the background
 *   'check'       Add Home's follow-up: waits for this server's running lookup
 *                 (never starts one), then answers from the database
 * The answer's `lookup` is 'found', 'none' (ATTOM has no record), 'pending' or
 * 'unavailable' (the lookup failed, or ATTOM isn't configured).
 *
 * @param {object} address HomeAddress row (id, address_line1_norm, address_line2_norm, city_norm, state, postal_code)
 * @returns {{ snapshot: object|null, detailData: object|null, attomPayload: object|null, lookup: string }}
 */
async function fetchAttomPropertyDetailBundleForAddress(address, { lookup = 'wait' } = {}) {
  if (lookup === 'wait') {
    const bundle = await readThroughAddress(address);
    return { ...bundle, lookup: bundle.attomPayload ? 'found' : bundle.noResult ? 'none' : 'unavailable' };
  }
  const id = `address:${address.id}`;
  let known = await storedForAddress(address);
  if (!known.stored && !known.none) {
    if (lookup === 'check') {
      await settleLookup(id, ADDRESS_CHECK_WAIT_MS);
      known = await storedForAddress(address);
    } else {
      lookupAddress(address);
    }
  }
  if (known.stored) {
    return { ...buildAttomPropertyDetailResult(buildDetailResponseFromStoredPayload(known.stored), known.stored.fetched_at), lookup: 'found' };
  }
  if (known.none) return { ...NO_ADDRESS_RECORD, lookup: 'none' };
  return { ...NO_ADDRESS_RECORD, lookup: lookupState(id) === 'pending' ? 'pending' : 'unavailable' };
}

/**
 * The server's own Add Home lookup for a validated address, at any age, or
 * null. Never asks ATTOM.
 */
async function getAddressAttomPropertyDetail(addressId) {
  if (!addressId) return null;
  try {
    const row = await placeSectionCache.readRow(addressDetailCacheKey(addressId), ADDRESS_DETAIL_SECTION);
    return validAttomPropertyDetail(row?.payload);
  } catch (err) {
    logger.warn('Address ATTOM copy read failed', { error: err.message });
    return null;
  }
}

module.exports = {
  getProfile,
  factsOnly,
  getHomeAttomPropertyDetail,
  getCachedAttomValue,
  CACHE_TTL_DAYS,
  fetchAttomPropertyDetailSnapshot,
  fetchAttomPropertyDetailBundle,
  fetchAttomPropertyDetailBundleForAddress,
  getAddressAttomPropertyDetail,
  propertyDetailCacheRequest,
  buildFallbackProfile,
  buildProfileFromRecord,
};
